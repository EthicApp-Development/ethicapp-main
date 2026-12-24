// The dashboard's "Restart phase" dialog (epic #1414, #1423): it says what a
// restart of the phase in progress does, counts the responses and messages
// that move to the superseded run, takes an optional reason, and restarts the
// phase through ActivityStateService.restartPhase, which sends the phase
// clock's `startedAt` as `expectedStartedAt` (wave 4 contract 26).
//
// While the request runs the dialog cannot be closed, so a second click sends
// nothing; and a request that arrives after another restart is refused with
// 409 PHASE_RESTARTED. That refusal closes the dialog with `alreadyRestarted`,
// since the dashboard already read the phase again; other refusals keep the
// dialog open and say why.

import { correctionErrorView } from "../helpers/correction-outcomes.js";
import { RESTART_REASON_MAX_LENGTH, restartReason } from "../helpers/phase-restart.js";

const TEMPLATE_URL =
    "/assets/static/views/teacher/fragments/phase-restart-modal.template.html";

export function PhaseRestartModalController($scope, $uibModalInstance, dialog) {
    const $ctrl = this;

    $ctrl.phase = { number: dialog.phaseNumber };
    $ctrl.impact = dialog.impact ?? null;
    $ctrl.reasonMaxLength = RESTART_REASON_MAX_LENGTH;
    $ctrl.form = { reason: "" };
    $ctrl.submitting = false;
    $ctrl.error = null;

    $ctrl.confirm = async function() {
        if ($ctrl.submitting) {
            return;
        }
        $ctrl.submitting = true;
        $ctrl.error = null;
        try {
            const outcome = await dialog.restart(restartReason($ctrl.form.reason));
            $ctrl.submitting = false;
            if (outcome.ok) {
                $uibModalInstance.close({
                    restarted:        true,
                    alreadyRestarted: false,
                    phaseNumber:      dialog.phaseNumber,
                });
                return;
            }
            if (outcome.code === "PHASE_RESTARTED") {
                $uibModalInstance.close({
                    restarted:        false,
                    alreadyRestarted: true,
                    phaseNumber:      dialog.phaseNumber,
                });
                return;
            }
            $ctrl.error = correctionErrorView(outcome);
        } finally {
            $ctrl.submitting = false;
            $scope.$applyAsync();
        }
    };

    $ctrl.cancel = function() {
        if (!$ctrl.submitting) {
            $uibModalInstance.dismiss("cancel");
        }
    };

    $scope.$on("modal.closing", (event, reason, closed) => {
        if ($ctrl.submitting && !closed) {
            event.preventDefault();
        }
    });
}

const MODAL_CONTROLLER = ["$scope", "$uibModalInstance", "dialog", PhaseRestartModalController];

export function PhaseRestartDialogService($uibModal, ActivityStateService) {
    return {
        /**
         * Opens the dialog for the activity's current phase.
         *
         * @param {Object} options
         * @param {number} options.sessionId
         * @param {number} options.phaseId The current phase's id.
         * @param {number} options.phaseNumber
         * @param {{ responses: number, participants: number,
         *   messages: number }|null} options.impact
         * @returns {Promise<{ restarted: boolean, alreadyRestarted: boolean,
         *   phaseNumber: number }|null>} null when the dialog was cancelled.
         */
        open({ sessionId, phaseId, phaseNumber, impact = null }) {
            return $uibModal.open({
                templateUrl:  TEMPLATE_URL,
                controller:   MODAL_CONTROLLER,
                controllerAs: "$ctrl",
                resolve:      {
                    dialog: () => ({
                        phaseNumber,
                        impact,
                        restart: reason => ActivityStateService.restartPhase(sessionId, phaseId,
                            { reason }),
                    }),
                },
                ariaLabelledBy:  "phaseRestartTitle",
                ariaDescribedBy: "phaseRestartBody",
                windowClass:     "phase-restart-dialog",
            }).result.then(result => result ?? null, () => null);
        },
    };
}
