// The dashboard's "Restart phase" dialog (epic #1414, #1423): it says what a
// restart of the phase in progress does, counts the responses and messages
// that move to the superseded run, takes an optional reason, and restarts the
// phase through ActivityStateService.restartPhase.
//
// The phase clock's `startedAt` is taken when the dialog opens and sent as
// `expectedStartedAt` (wave 4 contract 26), so a restart made while the
// dialog was open, by another dashboard or a double click, is refused with
// 409 PHASE_RESTARTED. That refusal closes the dialog with
// `alreadyRestarted`, since the dashboard already read the phase again; so
// does a restart of the phase announced while the dialog is open. Other
// refusals keep the dialog open and say why. While the request runs the
// dialog cannot be closed.

import { correctionErrorView } from "../helpers/correction-outcomes.js";
import { RESTART_REASON_MAX_LENGTH, restartReason } from "../helpers/phase-restart.js";
import { isRestart } from "../helpers/phase-transition-sync.js";
import { isSessionEvent } from "../helpers/phase-clock-state.js";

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
    let closed = false;

    function closeWith(result) {
        closed = true;
        $uibModalInstance.close({ ...result, phaseNumber: dialog.phaseNumber });
    }

    // The phase restarted elsewhere while the dialog is open: this
    // dashboard's own restart is still running when its notice arrives, and
    // is not taken for another one.
    dialog.onRestartedElsewhere = function() {
        if ($ctrl.submitting || closed) {
            return;
        }
        $scope.$applyAsync(() => closeWith({ restarted: false, alreadyRestarted: true }));
    };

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
                closeWith({ restarted: true, alreadyRestarted: false });
                return;
            }
            if (outcome.code === "PHASE_RESTARTED") {
                closeWith({ restarted: false, alreadyRestarted: true });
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
         *   The phase clock is read, when needed, before the dialog opens.
         */
        async open({ sessionId, phaseId, phaseNumber, impact = null }) {
            const expectedStartedAt = await ActivityStateService.restartExpectation(sessionId,
                phaseId);
            const dialog = {
                phaseNumber,
                impact,
                onRestartedElsewhere: null,
                restart:              reason => ActivityStateService.restartPhase(sessionId,
                    phaseId, { reason, expectedStartedAt }),
            };
            const followRestarts = (notice) => {
                if (isRestart(notice) && isSessionEvent(notice, sessionId)
                    && Number(notice.phaseId) === Number(phaseId)) {
                    dialog.onRestartedElsewhere?.(notice);
                }
            };
            ActivityStateService.registerListener("onPhaseTransition", followRestarts);
            try {
                return await $uibModal.open({
                    templateUrl:     TEMPLATE_URL,
                    controller:      MODAL_CONTROLLER,
                    controllerAs:    "$ctrl",
                    resolve:         { dialog: () => dialog },
                    ariaLabelledBy:  "phaseRestartTitle",
                    ariaDescribedBy: "phaseRestartBody",
                    windowClass:     "phase-restart-dialog",
                }).result.then(result => result ?? null, () => null);
            } finally {
                ActivityStateService.unregisterListener("onPhaseTransition", followRestarts);
            }
        },
    };
}
