// The editor of a semantic differential item's definition (#1329): the
// question, the poles, the scale and the justification settings of
// `item.definition` (canonical-schemas/items/semantic-differential/
// definition-v1.schema.json). Empty texts and short minimum lengths are
// marked while typing; whether the item is complete is the server's to say,
// and the errors it stored for this item are shown at the top.
import {
    MIN_JUSTIFICATION_LENGTH,
} from "../../../../common/modules/design-templates/sd.template.js";
import {
    addScaleTick,
    isBlankText,
    isMinimumLengthTooShort,
    normalizeJustificationSettings,
    removeScaleTick,
    scaleOptions,
} from "../helpers/sd-item-definition.js";

// The edits themselves are in helpers/sd-item-definition.js, which the React
// design editor shares (#1558).
function SDItemEditController() {
    const vm = this;
    vm.minJustificationLength = MIN_JUSTIFICATION_LENGTH;

    vm.buildOptions = scaleOptions;

    vm.addScaleTick = function() {
        vm.definition.points = addScaleTick(vm.definition.points);
    };

    vm.removeScaleTick = function() {
        vm.definition.points = removeScaleTick(vm.definition.points);
    };

    // The editor reports text/markdown (#767).
    vm.setQuestionText = function(text, contentType) {
        vm.definition.q_text = text;
        vm.definition.q_text_content_type = contentType;
    };

    vm.isBlank = isBlankText;

    vm.isMinimumLengthTooShort = function() {
        return isMinimumLengthTooShort(vm.definition);
    };

    // Without justification there is no minimum length; with one, a minimum
    // length that is turned on and not a whole number starts at five words.
    vm.normalizeJustificationSettings = function() {
        Object.assign(vm.definition, normalizeJustificationSettings(vm.definition));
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
