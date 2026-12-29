// The dashboard's "Correct" dialog for one item of a phase (epic #1414,
// #1423): the item's texts, its structural fields with a note on what
// changing them does, an optional reason and "Also correct the design".
//
// What it sends follows helpers/item-corrections.js: a text correction of a
// started phase's item instance or of a phase not started yet, or a
// structural correction with the phase's whole item list. For the phase in
// progress a structural correction restarts the phase, so the dialog first
// asks the teacher to confirm, counting what moves to the superseded run,
// and only then sends `restart: true` (wave 4 contract 26). When the server
// classifies the correction differently (STRUCTURAL_CHANGE on a text
// correction, RESTART_REQUIRED on a structural one) the dialog follows it.
//
// While a request runs the dialog cannot be closed, so a second click sends
// nothing. A refusal keeps it open and says why. With "Also correct the
// design" the dialog shows what reached the design before it closes.

import {
    CORRECTION_ACTIONS,
    PHASE_STATUS,
    SCALE_POINTS,
    classifyDefinitionChange,
    correctionPlan,
    itemsWithDefinition,
    normalizeJustification,
    structureEditable,
    textEditorKind,
} from "../helpers/item-corrections.js";
import {
    DIALOG_STEPS,
    REFUSAL_STEPS,
    correctionErrorView,
    correctionRefusalStep,
    correctionResult,
    designCarryView,
} from "../helpers/correction-outcomes.js";
import {
    RESTART_REASON_MAX_LENGTH,
    restartExpectedStartedAt,
    restartReason,
    restartedSince,
} from "../helpers/phase-restart.js";
import {
    MIN_JUSTIFICATION_LENGTH,
} from "../../../../common/modules/design-templates/sd.template.js";

const TEMPLATE_URL =
    "/assets/static/views/teacher/fragments/item-correction-modal.template.html";

export function ItemCorrectionModalController($scope, $uibModalInstance, dialog) {
    const $ctrl = this;
    const { service, sessionId, phase, item } = dialog;

    $ctrl.phase = phase;
    $ctrl.item = item;
    $ctrl.impact = dialog.impact ?? null;
    $ctrl.before = structuredClone(item.definition ?? {});
    $ctrl.definition = structuredClone(item.definition ?? {});
    $ctrl.questionEditor = textEditorKind($ctrl.before.q_text_content_type);
    $ctrl.structureEditable = structureEditable(phase.status);
    // A phase not started stores no reason (the snapshot route keeps none).
    $ctrl.takesReason = phase.status !== PHASE_STATUS.PENDING;
    $ctrl.reasonMaxLength = RESTART_REASON_MAX_LENGTH;
    $ctrl.minPoints = SCALE_POINTS.MIN;
    $ctrl.maxPoints = SCALE_POINTS.MAX;
    $ctrl.minJustificationLength = MIN_JUSTIFICATION_LENGTH;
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

    function confirmRestartStep(phaseId = null) {
        if (!seenStartedAt) {
            restartPhaseId = restartPhaseId ?? phaseId;
            seenStartedAt = restartExpectedStartedAt(dialog.phaseClock?.(), restartPhaseId);
        }
        $ctrl.step = DIALOG_STEPS.CONFIRM_RESTART;
    }

    $ctrl.change = function() {
        return classifyDefinitionChange(item.type, $ctrl.before, $ctrl.definition);
    };

    $ctrl.plan = function() {
        return correctionPlan({ phaseStatus: phase.status, kind: $ctrl.change().kind });
    };

    $ctrl.canSave = function() {
        const { action } = $ctrl.plan();
        return !$ctrl.submitting && action !== CORRECTION_ACTIONS.NONE
            && action !== CORRECTION_ACTIONS.REFUSED;
    };

    // The rich text editor reports Markdown; only a Markdown question uses it.
    $ctrl.setQuestionText = function(text) {
        $ctrl.definition.q_text = text;
    };

    $ctrl.isBlank = function(value) {
        return typeof value !== "string" || value.trim() === "";
    };

    // As the design editor: without justification there is no minimum
    // length; with one, a minimum that is turned on starts at five words.
    // (helpers/item-corrections.js normalizeJustification).
    $ctrl.normalizeJustification = function() {
        Object.assign($ctrl.definition, normalizeJustification($ctrl.definition));
    };

    function reason() {
        return $ctrl.takesReason ? restartReason($ctrl.form.reason) : null;
    }

    function request(action, restart) {
        const applyToDesign = $ctrl.form.applyToDesign === true;
        const definition = structuredClone($ctrl.definition);
        if (action === CORRECTION_ACTIONS.TEXT_INSTANCE) {
            return service.correctItemInstance(sessionId, item.itemInstanceId,
                { definition, reason: reason(), applyToDesign });
        }
        if (action === CORRECTION_ACTIONS.TEXT_SNAPSHOT) {
            return service.correctSnapshotItem(sessionId, phase.key, item.key,
                { definition, applyToDesign });
        }
        return service.correctPhaseItems(sessionId, phase.key, {
            items:             itemsWithDefinition(dialog.snapshotItems, item.key, definition),
            restart,
            reason:            reason(),
            applyToDesign,
            expectedStartedAt: restart ? seenStartedAt : null,
        });
    }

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

    async function submit(action, restart) {
        $ctrl.submitting = true;
        $ctrl.error = null;
        try {
            const outcome = await request(action, restart);
            $ctrl.submitting = false;
            if (outcome.ok) {
                finish(outcome.data);
                return;
            }
            // A structural change in a text correction, or a phase in
            // progress that the correction restarts
            // (helpers/correction-outcomes.js correctionRefusalStep).
            const next = correctionRefusalStep({ outcome, action, restart,
                phaseStatus: phase.status });
            if (next.step === REFUSAL_STEPS.CONFIRM_RESTART) {
                confirmRestartStep(next.phaseId);
                return;
            }
            if (next.step === REFUSAL_STEPS.RETRY_STRUCTURAL) {
                await submit(CORRECTION_ACTIONS.STRUCTURAL, false);
                return;
            }
            $ctrl.step = DIALOG_STEPS.EDIT;
            $ctrl.error = next.error;
        } finally {
            $ctrl.submitting = false;
            $scope.$applyAsync();
        }
    }

    $ctrl.save = function() {
        if (!$ctrl.canSave()) {
            return Promise.resolve();
        }
        const plan = $ctrl.plan();
        if (plan.action === CORRECTION_ACTIONS.STRUCTURAL && plan.restart) {
            $ctrl.error = null;
            confirmRestartStep();
            return Promise.resolve();
        }
        return submit(plan.action, false);
    };

    $ctrl.confirmRestart = function() {
        if ($ctrl.submitting) {
            return Promise.resolve();
        }
        if (restartedElsewhere()) {
            return Promise.resolve();
        }
        return submit(CORRECTION_ACTIONS.STRUCTURAL, true);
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

    // Escape and the backdrop wait for the request too.
    $scope.$on("modal.closing", (event, reasonOrResult, closed) => {
        if ($ctrl.submitting && !closed) {
            event.preventDefault();
        }
    });
}

const MODAL_CONTROLLER = ["$scope", "$uibModalInstance", "dialog", ItemCorrectionModalController];

export function ItemCorrectionDialogService($uibModal, ActivityCorrectionsService) {
    return {
        /**
         * Opens the dialog for one item.
         *
         * @param {Object} options
         * @param {number} options.sessionId
         * @param {number|null} options.designId The activity's library design.
         * @param {{ number: number, key: string, status: string,
         *   stageId: number|null }} options.phase
         *   A phase of helpers/activity-design-view.js.
         * @param {Object} options.item One of the phase's items.
         * @param {Array<Object>} options.snapshotItems The snapshot phase's items.
         * @param {Array<Object>} options.designPhases The snapshot's phases.
         * @param {{ responses: number, participants: number,
         *   messages: number }|null} options.impact
         *   What a restart of the phase in progress moves to the superseded run.
         * @param {Function} [options.phaseClock] The activity's kept phase
         *   clock (ActivityStateService.getPhaseClock), to stop a restart of
         *   a phase that restarted meanwhile.
         * @returns {Promise<Object|null>} correctionResult() of what was
         *   saved, or null when nothing was.
         */
        open({ sessionId, designId = null, phase, item, snapshotItems = [], designPhases = [],
            impact = null, phaseClock = null }) {
            const dialog = {
                service: ActivityCorrectionsService,
                sessionId,
                designId,
                phase,
                item,
                snapshotItems,
                designPhases,
                impact,
                phaseClock,
                saved:   null,
            };
            return $uibModal.open({
                templateUrl:     TEMPLATE_URL,
                controller:      MODAL_CONTROLLER,
                controllerAs:    "$ctrl",
                resolve:         { dialog: () => dialog },
                ariaLabelledBy:  "itemCorrectionTitle",
                ariaDescribedBy: "itemCorrectionBody",
                windowClass:     "item-correction-dialog",
                size:            "lg",
                backdrop:        "static",
            }).result.then(
                result => result ?? dialog.saved,
                () => dialog.saved
            );
        },
    };
}
