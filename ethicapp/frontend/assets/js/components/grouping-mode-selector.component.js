// How a team phase forms its groups: `phase.grouping_algorithm`, "random" or
// "preserve", or null until the designer picks one (#1329). The problems the
// server reports as incomplete (#1325) are marked here while the designer
// picks: no algorithm, and preserving groups with no earlier team phase that
// forms them.
const GROUPING_MODES = Object.freeze([
    { name: "random", description: "random_groups_description_text" },
    { name: "preserve", description: "preserve_groups_description_text" },
]);

function GroupingModeSelectorController() {
    const vm = this;

    vm.groupingModes = GROUPING_MODES;

    // Translation keys of the selection's problems, for the hint under it.
    vm.problems = function () {
        const mode = vm.phase?.grouping_algorithm ?? null;
        if (vm.phase?.mode !== "team") {
            return [];
        }
        if (mode === null || mode === "") {
            return ["error_must_select_grouping_algorithm"];
        }
        if (mode !== "preserve") {
            return [];
        }
        if (vm.phaseIndex === 0) {
            return ["error_cannot_preserve_groups_phase1"];
        }
        const formsGroupsBefore = (vm.design?.phases ?? [])
            .slice(0, vm.phaseIndex)
            .some(phase => phase.mode === "team" && phase.grouping_algorithm);
        return formsGroupsBefore ? [] : ["error_no_previous_grouping"];
    };
}

const groupingModeSelectorComponent = {
    bindings: {
        phase:      "<",
        phaseIndex: "<",
        design:     "<",
    },
    template: `
    <div class="grouping-mode-selector">
        <label for="groupingMode-{{ $ctrl.phase.key }}">
            {{ 'grouping_mode_label_text' | translate }}
        </label>
        <select id="groupingMode-{{ $ctrl.phase.key }}"
                class="form-control"
                ng-class="{'input-warning': $ctrl.problems().length > 0}"
                ng-model="$ctrl.phase.grouping_algorithm"
                ng-options="mode.name as (mode.description | translate)
                    for mode in $ctrl.groupingModes">
            <option value="">{{ 'no_grouping_mode_selected_text' | translate }}</option>
        </select>
        <div class="error-message" ng-repeat="problem in $ctrl.problems() track by problem">
            <span class="text-danger">{{ problem | translate }}</span>
        </div>
    </div>
    `,
    controller: GroupingModeSelectorController,
};

export default groupingModeSelectorComponent;
