// The earlier phases whose responses a phase shows (#1329):
// `phase.prevPhasesResponse` holds their keys (epic #1321, decision C), so a
// choice follows its phase when phases move. The choices are the phases
// before this one, numbered as the editor numbers them; they are rebuilt only
// when the phases before it change.
import {
    isPreviousPhaseSelected,
    previousPhaseChoices,
    togglePreviousPhase,
} from "../helpers/phase-edition-helpers.js";

function PreviousPhasesSelectorController($scope) {
    const vm = this;

    vm.choices = [];
    vm.idPrefix = `previous-phase-${$scope.$id}`;
    let signature = null;

    vm.$doCheck = function() {
        const choices = previousPhaseChoices(vm.design, vm.phaseIndex);
        const next = choices.map(choice => choice.key).join(",");
        if (next !== signature) {
            signature = next;
            vm.choices = choices;
        }
    };

    vm.isSelected = function(choice) {
        return isPreviousPhaseSelected(vm.phase, choice.key);
    };

    vm.toggle = function(choice) {
        togglePreviousPhase(vm.design, vm.phase, choice.key);
    };
}

PreviousPhasesSelectorController.$inject = ["$scope"];

const previousPhasesSelectorComponent = {
    bindings: {
        phase:      "<",
        phaseIndex: "<",
        design:     "<",
    },
    template: `
    <div class="prev-phases-selector" ng-if="$ctrl.choices.length > 0">
        <label>{{ 'show_previous_phase_responses_text' | translate }}</label>
        <div class="phases-container">
            <div class="phase-item" ng-repeat="choice in $ctrl.choices track by choice.key">
                <input type="checkbox"
                    id="{{ $ctrl.idPrefix }}-{{ choice.key }}"
                    ng-checked="$ctrl.isSelected(choice)"
                    ng-click="$ctrl.toggle(choice)">
                <label for="{{ $ctrl.idPrefix }}-{{ choice.key }}">
                    {{ 'phase_title_prefix' | translate }} {{ choice.number }}
                </label>
            </div>
        </div>
    </div>
    `,
    controller: PreviousPhasesSelectorController,
};

export default previousPhasesSelectorComponent;
