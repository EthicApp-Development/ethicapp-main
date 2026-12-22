// The questions a phase's AI agents receive as context (roadmap #1294
// decision 6, #1329): `phase.externalServices.contextItemKeys`, shown under
// the phase's services once one is enabled. Every question is selected by
// default, and the designer keeps at least one selected
// (helpers/context-items.js). The choices are rebuilt only when the phase's
// questions or their texts change.
import {
    canUnselectContextItem,
    contextItemChoices,
    isContextItemSelected,
    setContextItemSelected,
} from "../helpers/context-items.js";

function ContextItemsPickerController($scope) {
    const vm = this;

    vm.choices = [];
    vm.idPrefix = `context-item-${$scope.$id}`;
    let signature = null;

    vm.$doCheck = function() {
        const choices = contextItemChoices(vm.phase);
        const next = JSON.stringify(choices);
        if (next !== signature) {
            signature = next;
            vm.choices = choices;
        }
    };

    vm.isSelected = function(choice) {
        return isContextItemSelected(vm.phase, choice.key);
    };

    // The last selected question cannot be unselected: an empty list would
    // mean every question.
    vm.isLocked = function(choice) {
        return vm.readOnly === true
            || (vm.isSelected(choice) && !canUnselectContextItem(vm.phase, choice.key));
    };

    vm.toggle = function(choice) {
        if (vm.isLocked(choice)) {
            return;
        }
        setContextItemSelected(vm.phase, choice.key, !vm.isSelected(choice));
    };
}

ContextItemsPickerController.$inject = ["$scope"];

const contextItemsPickerComponent = {
    bindings: {
        phase:    "<",
        readOnly: "<?",
    },
    template: `
    <fieldset class="context-items-picker" data-testid="context-items-picker">
        <legend class="context-items-picker-title">
            {{ 'context_items_title' | translate }}
        </legend>
        <p class="help-block">{{ 'context_items_help' | translate }}</p>
        <p class="help-block" ng-if="$ctrl.choices.length === 0">
            {{ 'context_items_none' | translate }}
        </p>
        <div class="checkbox context-items-choice"
            ng-repeat="choice in $ctrl.choices track by choice.key">
            <label for="{{ $ctrl.idPrefix }}-{{ choice.key }}">
                <input type="checkbox"
                    id="{{ $ctrl.idPrefix }}-{{ choice.key }}"
                    ng-checked="$ctrl.isSelected(choice)"
                    ng-disabled="$ctrl.isLocked(choice)"
                    ng-click="$ctrl.toggle(choice)">
                <strong>
                    {{ 'context_items_question' | translate:{ number: choice.number } }}
                </strong>
                <span ng-if="choice.text">{{ choice.text }}</span>
                <span class="text-muted" ng-if="!choice.text">
                    {{ 'context_items_question_without_text' | translate }}
                </span>
            </label>
        </div>
        <p class="help-block" ng-if="$ctrl.choices.length > 1">
            {{ 'context_items_at_least_one' | translate }}
        </p>
    </fieldset>
    `,
    controller: ContextItemsPickerController,
};

export default contextItemsPickerComponent;
