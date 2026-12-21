// Semantic differential items of an `ethicapp-design/v2` document (epic
// #1321, #1329): `{ key, type, definitionSchema, definition }`, the
// definition following canonical-schemas/items/semantic-differential/
// definition-v1.schema.json. And the new design the create page makes: one
// phase with one question.
import { newKey } from "../item-keys.js";
import { newDesignDocument, newPhase } from "./design-v2.template.js";

export const SEMANTIC_DIFFERENTIAL_TYPE = "semantic-differential";
export const SEMANTIC_DIFFERENTIAL_DEFINITION_SCHEMA = "semantic-differential/v1";
export const DEFAULT_POINTS = 7;
// In words, as the item type registry requires.
export const MIN_JUSTIFICATION_LENGTH = 5;

/**
 * A semantic differential definition with every field of the schema: empty
 * texts, seven points and no justification unless `overrides` say otherwise.
 * @param {object} [overrides] definition fields to set
 * @returns {object}
 */
export function newSemanticDifferentialDefinition(overrides = {}) {
    return {
        q_text:                                "",
        l_pole:                                "",
        r_pole:                                "",
        points:                                DEFAULT_POINTS,
        just_required:                         false,
        justification_minimum_length_required: false,
        min_just_length:                       0,
        ...overrides,
    };
}

/**
 * A new semantic differential item, with a new key.
 * @param {object} [overrides] definition fields to set
 * @returns {{ key: string, type: string, definitionSchema: string, definition: object }}
 */
export function newSemanticDifferentialItem(overrides = {}) {
    return {
        key:              newKey(),
        type:             SEMANTIC_DIFFERENTIAL_TYPE,
        definitionSchema: SEMANTIC_DIFFERENTIAL_DEFINITION_SCHEMA,
        definition:       newSemanticDifferentialDefinition(overrides),
    };
}

/**
 * The document of a new semantic differential design: one individual phase
 * with one question that asks for a justification of at least five words,
 * as the v1 template did.
 * @param {string} title
 * @returns {object}
 */
export function newSemanticDifferentialDesign(title) {
    const question = newSemanticDifferentialItem({
        just_required:                         true,
        justification_minimum_length_required: true,
        min_just_length:                       MIN_JUSTIFICATION_LENGTH,
    });
    return newDesignDocument(title, [newPhase({ items: [question] })]);
}

// The response of a v1 semantic differential activity, for the runtime
// (backend/helpers/student-activity-state-helper.js).
export const sdResponseTemplate = {
    iteration: 0,
    comment: '',
    sel: 0,
    did: 0
};
