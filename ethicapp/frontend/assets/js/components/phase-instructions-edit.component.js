// A phase's instructions (#1329). An ethicapp-design/v2 phase always has
// `instructions`, and the design is complete only when they are written
// (epic #1321), so the editor is always shown and an empty text is marked
// while typing.
function PhaseInstructionsEditController() {
    const vm = this;

    // The editor reports text/markdown (#767).
    vm.setInstructions = function (text, contentType) {
        vm.phase.instructions = text;
        vm.phase.instructionsContentType = contentType;
    };

    vm.isInstructionsInvalid = function () {
        return typeof vm.phase.instructions !== "string" || vm.phase.instructions.trim().length === 0;
    };
}

const phaseInstructionsEditComponent = {
    bindings: {
        phase: "<",
    },
    template: `
    <div>
        <hr style="margin-top: 1.5em; margin-bottom: 1.25em">
        <h4>{{ 'phase_instructions_title' | translate }}</h4>
        <p class="help-block">{{ 'phase_instructions_help' | translate }}</p>
        <rich-text-editor
            text="$ctrl.phase.instructions"
            content-type="$ctrl.phase.instructionsContentType"
            label="{{ 'phase_instructions_title' | translate }}"
            placeholder="{{ 'phase_instructions_placeholder' | translate }}"
            invalid="$ctrl.isInstructionsInvalid()"
            on-change="$ctrl.setInstructions(text, contentType)">
        </rich-text-editor>
    </div>
    `,
    controller: PhaseInstructionsEditController
};

export default phaseInstructionsEditComponent;
