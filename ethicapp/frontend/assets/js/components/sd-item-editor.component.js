// The editor of a semantic differential item's definition (#1329): the
// question, the poles, the scale and the justification settings of
// `item.definition` (canonical-schemas/items/semantic-differential/
// definition-v1.schema.json). Empty texts and short minimum lengths are
// marked while typing; whether the item is complete is the server's to say,
// and the errors it stored for this item are shown at the top.
import {
    MIN_JUSTIFICATION_LENGTH,
} from "../../../../common/modules/design-templates/sd.template.js";

const MIN_POINTS = 2;
const MAX_POINTS = 10;

function SDItemEditController() {
    const vm = this;
    vm.minJustificationLength = MIN_JUSTIFICATION_LENGTH;

    vm.buildOptions = function(points) {
        return Array.from({ length: Number.isInteger(points) ? points : 0 }, (_, i) => i + 1);
    };

    vm.addScaleTick = function() {
        vm.definition.points = Math.min(MAX_POINTS, vm.definition.points + 1);
    };

    vm.removeScaleTick = function() {
        vm.definition.points = Math.max(MIN_POINTS, vm.definition.points - 1);
    };

    // The editor reports text/markdown (#767).
    vm.setQuestionText = function(text, contentType) {
        vm.definition.q_text = text;
        vm.definition.q_text_content_type = contentType;
    };

    vm.isBlank = function(value) {
        return typeof value !== "string" || value.trim() === "";
    };

    vm.isMinimumLengthTooShort = function() {
        return vm.definition.just_required
            && vm.definition.justification_minimum_length_required
            && (!Number.isInteger(vm.definition.min_just_length)
                || vm.definition.min_just_length < MIN_JUSTIFICATION_LENGTH);
    };

    // Without justification there is no minimum length; with one, a minimum
    // length that is turned on starts at five words.
    vm.normalizeJustificationSettings = function() {
        if (!vm.definition.just_required) {
            vm.definition.justification_minimum_length_required = false;
            vm.definition.min_just_length = 0;
            return;
        }
        if (vm.definition.justification_minimum_length_required
            && !Number.isInteger(vm.definition.min_just_length)) {
            vm.definition.min_just_length = MIN_JUSTIFICATION_LENGTH;
        }
        if (!vm.definition.justification_minimum_length_required) {
            vm.definition.min_just_length = 0;
        }
    };
}

const sdItemEditorComponent = {
    bindings: {
        // The item's definition, edited in place.
        definition: "=",
        // The completeness errors the server stored for the item (#1325),
        // as helpers/design-error-view.js places them.
        errors:     "<?",
        // The design's case videos (#787), for the question text's editor.
        caseVideos: "<?",
    },
    transclude:  true,
    templateUrl: "/assets/static/views/teacher/fragments/sd-item-editor.template.html",
    controller:  SDItemEditController,
};

export default sdItemEditorComponent;
