// The dashboard's "Edit instructions" dialog for a phase (epic #1414,
// #1423): the instructions of the phase in progress or of a later one, sent
// with PATCH /activities/:sid/phases/:phase_id/instructions, and "Also
// correct the design". Participants keep their answers; the server stores no
// reason for an instructions correction.
//
// The instructions keep their content type: Markdown instructions are edited
// with the rich text editor, plain ones as plain text, and the content type
// is not sent, so the server keeps the phase's.
//
// While the request runs the dialog cannot be closed. A refusal keeps it
// open and says why. With "Also correct the design" the dialog shows what
// reached the design before it closes.

import { textEditorKind } from "../helpers/item-corrections.js";
import {
    DIALOG_STEPS,
    correctionErrorView,
    correctionResult,
    designCarryView,
} from "../helpers/correction-outcomes.js";

const TEMPLATE_URL =
    "/assets/static/views/teacher/fragments/phase-instructions-modal.template.html";

export function PhaseInstructionsModalController($scope, $uibModalInstance, dialog) {
    const $ctrl = this;
    const { service, sessionId, phase } = dialog;

    $ctrl.phase = phase;
    $ctrl.before = typeof phase.instructions === "string" ? phase.instructions : "";
    $ctrl.form = { instructions: $ctrl.before, applyToDesign: false };
    $ctrl.contentType = phase.instructionsContentType ?? null;
    $ctrl.editor = textEditorKind($ctrl.contentType);
    $ctrl.step = DIALOG_STEPS.EDIT;
    $ctrl.submitting = false;
    $ctrl.error = null;
    $ctrl.result = null;
    $ctrl.designView = null;

    $ctrl.setInstructions = function(text) {
        $ctrl.form.instructions = text;
    };

    $ctrl.isBlank = function() {
        return typeof $ctrl.form.instructions !== "string" || $ctrl.form.instructions.trim() === "";
    };

    $ctrl.changed = function() {
        return $ctrl.form.instructions !== $ctrl.before;
    };

    $ctrl.canSave = function() {
        return !$ctrl.submitting && $ctrl.changed() && !$ctrl.isBlank();
    };

    $ctrl.save = async function() {
        if (!$ctrl.canSave()) {
            return;
        }
        $ctrl.submitting = true;
        $ctrl.error = null;
        try {
            const outcome = await service.correctPhaseInstructions(sessionId, phase.key, {
                instructions:  $ctrl.form.instructions,
                applyToDesign: $ctrl.form.applyToDesign === true,
            });
            $ctrl.submitting = false;
            if (!outcome.ok) {
                $ctrl.error = correctionErrorView(outcome);
                return;
            }
            $ctrl.result = correctionResult(outcome.data, phase);
            dialog.saved = $ctrl.result;
            $ctrl.designView = designCarryView(outcome.data?.design,
                { designId: dialog.designId, phases: dialog.designPhases });
            if ($ctrl.designView) {
                $ctrl.step = DIALOG_STEPS.RESULT;
                return;
            }
            $uibModalInstance.close($ctrl.result);
        } finally {
            $ctrl.submitting = false;
            $scope.$applyAsync();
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

const MODAL_CONTROLLER = [
    "$scope", "$uibModalInstance", "dialog", PhaseInstructionsModalController,
];

export function PhaseInstructionsDialogService($uibModal, ActivityCorrectionsService) {
    return {
        /**
         * Opens the dialog for one phase.
         *
         * @param {Object} options
         * @param {number} options.sessionId
         * @param {number|null} options.designId The activity's library design.
         * @param {{ number: number, key: string, status: string, stageId: number|null,
         *   instructions: string, instructionsContentType: string|null }} options.phase
         *   A row of helpers/activity-corrections-view.js.
         * @param {Array<Object>} options.designPhases The snapshot's phases.
         * @returns {Promise<Object|null>} correctionResult() of what was
         *   saved, or null when nothing was.
         */
        open({ sessionId, designId = null, phase, designPhases = [] }) {
            const dialog = {
                service: ActivityCorrectionsService,
                sessionId,
                designId,
                phase,
                designPhases,
                saved:   null,
            };
            return $uibModal.open({
                templateUrl:     TEMPLATE_URL,
                controller:      MODAL_CONTROLLER,
                controllerAs:    "$ctrl",
                resolve:         { dialog: () => dialog },
                ariaLabelledBy:  "phaseInstructionsTitle",
                ariaDescribedBy: "phaseInstructionsBody",
                windowClass:     "phase-instructions-dialog",
                size:            "lg",
                backdrop:        "static",
            }).result.then(
                result => result ?? dialog.saved,
                () => dialog.saved
            );
        },
    };
}
