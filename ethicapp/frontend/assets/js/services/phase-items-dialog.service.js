// The dashboard's "Edit questions" dialog for a phase (epic #1414, #1423):
// a structural correction of the phase's item list. Questions are added
// (semantic differential, the type the design editor adds, up to its limit
// per phase), removed and reordered; a new question is written with the
// design editor's item editor (`sd-item-editor`). An existing question's
// texts and fields are corrected with its own "Correct" dialog.
//
// It sends the whole list with PUT /activities/:sid/phases/:phase_id/items.
// For a phase not started yet only the snapshot changes; for the phase in
// progress the correction restarts the phase, so the dialog first asks the
// teacher to confirm, counting what moves to the superseded run, and only
// then sends `restart: true` (wave 4 contract 26). A 200 `unchanged` answer
// says that nothing changed.

import {
    addDraftItem,
    canAddDraftItem,
    canSubmitItemsChange,
    itemsDraft,
    moveDraftItem,
    phaseItemsChange,
    removeDraftItem,
    ADDED_ITEM_TYPE,
} from "../helpers/phase-item-corrections.js";
import { PHASE_STATUS } from "../helpers/item-corrections.js";
import {
    DIALOG_STEPS,
    correctionErrorView,
    correctionResult,
    designCarryView,
} from "../helpers/correction-outcomes.js";
import {
    RESTART_REASON_MAX_LENGTH,
    restartExpectedStartedAt,
    restartReason,
    restartedSince,
} from "../helpers/phase-restart.js";
import { itemLimitReachedNote } from "../helpers/item-type-limit-messages.js";
import { itemView } from "../helpers/dashboard-item-views.js";
import { toPlainText } from "../helpers/rich-text.js";

const TEMPLATE_URL =
    "/assets/static/views/teacher/fragments/phase-items-modal.template.html";

export function PhaseItemsModalController($scope, $uibModalInstance, dialog) {
    const $ctrl = this;
    const { service, sessionId, phase } = dialog;
    const before = itemsDraft(phase.snapshotItems);
    const beforeKeys = new Set(before.map(item => item.key));

    $ctrl.phase = phase;
    $ctrl.impact = dialog.impact ?? null;
    $ctrl.caseVideos = Array.isArray(dialog.caseVideos) ? dialog.caseVideos : [];
    $ctrl.items = itemsDraft(phase.snapshotItems);
    $ctrl.takesReason = phase.status === PHASE_STATUS.CURRENT;
    $ctrl.reasonMaxLength = RESTART_REASON_MAX_LENGTH;
    $ctrl.limitNote = itemLimitReachedNote(ADDED_ITEM_TYPE);
    $ctrl.form = { reason: "", applyToDesign: false };
    $ctrl.step = DIALOG_STEPS.EDIT;
    $ctrl.submitting = false;
    $ctrl.error = null;
    $ctrl.result = null;
    $ctrl.designView = null;

    // The start of the phase in progress as the teacher saw it: when the
    // dialog opens, or when a phase that started meanwhile asks for a
    // restart. A restart made since then, by another dashboard, stops the
    // correction before it restarts the phase again.
    let restartPhaseId = phase.status === PHASE_STATUS.CURRENT ? phase.stageId : null;
    let seenStartedAt = restartPhaseId
        ? restartExpectedStartedAt(dialog.phaseClock?.(), restartPhaseId)
        : null;

    // The phase restarted since the teacher saw it: nothing is sent, and the
    // teacher is told to check the phase before correcting it again.
    function restartedElsewhere() {
        if (!restartedSince(seenStartedAt, dialog.phaseClock?.(), restartPhaseId)) {
            return false;
        }
        $ctrl.step = DIALOG_STEPS.EDIT;
        $ctrl.error = correctionErrorView({ status: 409, code: "RESTARTED_MEANWHILE" });
        return true;
    }

    // The server found the phase restarted since the start the dialog sent
    // (409 PHASE_RESTARTED): said as a restart made meanwhile, whose request
    // was sent and not applied (#1440).
    function restartedMeanwhile(outcome) {
        return outcome.code === "PHASE_RESTARTED"
            ? { ...outcome, code: "RESTARTED_NOT_APPLIED" }
            : outcome;
    }

    function confirmRestartStep(phaseId = null) {
        if (!seenStartedAt) {
            restartPhaseId = restartPhaseId ?? phaseId;
            seenStartedAt = restartExpectedStartedAt(dialog.phaseClock?.(), restartPhaseId);
        }
        $ctrl.step = DIALOG_STEPS.CONFIRM_RESTART;
    }

    $ctrl.isNew = function(item) {
        return !beforeKeys.has(item?.key);
    };

    // An existing question on one line, as the corrections tab lists it.
    $ctrl.summary = function(item) {
        const described = itemView(item?.type).describe(item?.definition);
        return toPlainText(described.text, described.contentType).replace(/\s+/gu, " ").trim();
    };

    $ctrl.canAdd = function() {
        return !$ctrl.submitting && canAddDraftItem($ctrl.items);
    };

    $ctrl.add = function() {
        if ($ctrl.canAdd()) {
            addDraftItem($ctrl.items);
        }
    };

    $ctrl.remove = function(index) {
        if (!$ctrl.submitting) {
            removeDraftItem($ctrl.items, index);
        }
    };

    $ctrl.move = function(index, step) {
        if (!$ctrl.submitting) {
            moveDraftItem($ctrl.items, index, index + step);
        }
    };

    $ctrl.change = function() {
        return phaseItemsChange(before, $ctrl.items);
    };

    $ctrl.canSave = function() {
        return !$ctrl.submitting && canSubmitItemsChange(before, $ctrl.items);
    };

    function finish(data) {
        $ctrl.result = correctionResult(data, phase);
        dialog.saved = $ctrl.result;
        $ctrl.designView = designCarryView(data?.design,
            { designId: dialog.designId, phases: dialog.designPhases });
        if ($ctrl.designView) {
            $ctrl.step = DIALOG_STEPS.RESULT;
            return;
        }
        $uibModalInstance.close($ctrl.result);
    }

    async function submit(restart) {
        $ctrl.submitting = true;
        $ctrl.error = null;
        try {
            const outcome = await service.correctPhaseItems(sessionId, phase.key, {
                items:             structuredClone($ctrl.items),
                restart,
                reason:            $ctrl.takesReason ? restartReason($ctrl.form.reason) : null,
                applyToDesign:     $ctrl.form.applyToDesign === true,
                expectedStartedAt: restart ? seenStartedAt : null,
            });
            $ctrl.submitting = false;
            if (outcome.ok) {
                finish(outcome.data);
                return;
            }
            // The phase is in progress (it may have started meanwhile).
            if (outcome.code === "RESTART_REQUIRED" && !restart) {
                confirmRestartStep(outcome.data?.phaseId ?? null);
                return;
            }
            $ctrl.step = DIALOG_STEPS.EDIT;
            $ctrl.error = correctionErrorView(restart ? restartedMeanwhile(outcome) : outcome);
        } finally {
            $ctrl.submitting = false;
            $scope.$applyAsync();
        }
    }

    $ctrl.save = function() {
        if (!$ctrl.canSave()) {
            return Promise.resolve();
        }
        if (phase.status === PHASE_STATUS.CURRENT) {
            $ctrl.error = null;
            confirmRestartStep();
            return Promise.resolve();
        }
        return submit(false);
    };

    $ctrl.confirmRestart = function() {
        if ($ctrl.submitting || restartedElsewhere()) {
            return Promise.resolve();
        }
        return submit(true);
    };

    $ctrl.backToEdit = function() {
        if (!$ctrl.submitting) {
            $ctrl.step = DIALOG_STEPS.EDIT;
        }
    };

    $ctrl.close = function() {
        $uibModalInstance.close($ctrl.result);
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

const MODAL_CONTROLLER = ["$scope", "$uibModalInstance", "dialog", PhaseItemsModalController];

export function PhaseItemsDialogService($uibModal, ActivityCorrectionsService) {
    return {
        /**
         * Opens the dialog for one phase in progress or not started yet.
         *
         * @param {Object} options
         * @param {number} options.sessionId
         * @param {number|null} options.designId The activity's library design.
         * @param {Object} options.phase A row of helpers/activity-corrections-view.js,
         *   with its `snapshotItems`.
         * @param {Array<Object>} options.designPhases The snapshot's phases.
         * @param {{ responses: number, participants: number,
         *   messages: number }|null} options.impact
         * @param {Array<Object>} [options.caseVideos] The case's videos, for the item editor.
         * @param {Function} [options.phaseClock] The activity's kept phase
         *   clock, to stop a restart of a phase that restarted meanwhile.
         * @returns {Promise<Object|null>} correctionResult() of what was
         *   saved, or null when nothing was.
         */
        open({ sessionId, designId = null, phase, designPhases = [], impact = null,
            caseVideos = [], phaseClock = null }) {
            const dialog = {
                service: ActivityCorrectionsService,
                sessionId,
                designId,
                phase,
                designPhases,
                impact,
                caseVideos,
                phaseClock,
                saved:   null,
            };
            return $uibModal.open({
                templateUrl:     TEMPLATE_URL,
                controller:      MODAL_CONTROLLER,
                controllerAs:    "$ctrl",
                resolve:         { dialog: () => dialog },
                ariaLabelledBy:  "phaseItemsTitle",
                ariaDescribedBy: "phaseItemsBody",
                windowClass:     "phase-items-dialog",
                size:            "lg",
                backdrop:        "static",
            }).result.then(
                result => result ?? dialog.saved,
                () => dialog.saved
            );
        },
    };
}
