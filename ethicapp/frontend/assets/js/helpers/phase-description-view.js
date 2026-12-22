// What the phase description shows of a design's phase (#1329): the design
// view page (`design-viewer`) and the activity dashboard both pass it the
// stored document, an `ethicapp-design/v2` document that holds keyed, typed
// items and names previous phases by key. Any other document is not
// described (#1380 removed the v1 branches).
import {
    DESIGN_V2_SCHEMA_VERSION,
} from "../../../../common/modules/design-templates/design-v2.template.js";
import {
    SEMANTIC_DIFFERENTIAL_TYPE,
} from "../../../../common/modules/design-templates/sd.template.js";

export function isDesignV2(design) {
    return design?.schemaVersion === DESIGN_V2_SCHEMA_VERSION;
}

/**
 * The description template's design type: a v2 design is described as a
 * semantic differential design, whose items are questions. Null for any
 * other document, which gets the default description.
 */
export function phaseDescriptionType(design) {
    return isDesignV2(design) ? "semantic_differential" : null;
}

function questionRow(definition) {
    return {
        text:                   definition?.q_text,
        contentType:            definition?.q_text_content_type,
        leftPole:               definition?.l_pole,
        rightPole:              definition?.r_pole,
        range:                  definition?.points,
        justificationRequired:  definition?.just_required === true,
        minJustificationLength: definition?.min_just_length ?? 0,
    };
}

/**
 * The phase's semantic differential questions as the templates show them.
 * @returns {Array<{ text, contentType, leftPole, rightPole, range,
 *   justificationRequired, minJustificationLength }>}
 */
export function phaseQuestions(design, phase) {
    if (!isDesignV2(design)) {
        return [];
    }
    return (Array.isArray(phase?.items) ? phase.items : [])
        .filter(item => item?.type === SEMANTIC_DIFFERENTIAL_TYPE)
        .map(item => questionRow(item.definition));
}

/**
 * How many items of a v2 phase the description cannot show: items of a type
 * that is not available yet, such as converted rankable lists (epic #1321,
 * decision D).
 */
export function unavailableItemCount(design, phase) {
    if (!isDesignV2(design)) {
        return 0;
    }
    return (Array.isArray(phase?.items) ? phase.items : [])
        .filter(item => item?.type !== SEMANTIC_DIFFERENTIAL_TYPE).length;
}

/**
 * The numbers of the phases whose responses the phase shows, which a v2
 * phase names by key.
 * @returns {number[]}
 */
export function previousPhaseNumbers(design, phase) {
    const previous = Array.isArray(phase?.prevPhasesResponse) ? phase.prevPhasesResponse : [];
    if (!isDesignV2(design)) {
        return [];
    }
    const phases = Array.isArray(design.phases) ? design.phases : [];
    return previous
        .map(key => phases.findIndex(candidate => candidate?.key === key) + 1)
        .filter(number => number > 0);
}
