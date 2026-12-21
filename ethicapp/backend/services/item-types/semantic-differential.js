import { COMPLETENESS_ERROR_CODES } from "./item-type-errors.js";

export const SEMANTIC_DIFFERENTIAL = "semantic-differential";

export const MIN_POINTS = 2;
// In words, as in v1 (ethicapp-v1.schema.json and the editor's
// MIN_JUSTIFICATION_WORDS).
export const MIN_JUSTIFICATION_LENGTH = 5;

const REQUIRED_TEXTS = ["q_text", "l_pole", "r_pole"];

/**
 * The completeness rules of a semantic differential definition, which v1
 * applied as conditional schema rules and editor checks:
 *
 * - the question and both poles are written (not only whitespace);
 * - the scale has at least two points;
 * - a minimum justification length requires justification, and is at least
 *   five words. "No justification, so no minimum length" is the same rule
 *   read the other way, so it is reported once, at
 *   `justification_minimum_length_required`.
 *
 * Runs only on a definition that matches `semantic-differential/v1`.
 * @param {object} definition
 * @returns {Array<{code: string, path: string}>}
 */
export function semanticDifferentialRules(definition) {
    const errors = [];
    for (const field of REQUIRED_TEXTS) {
        if (definition[field].trim() === "") {
            errors.push({ code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: `definition.${field}` });
        }
    }
    if (definition.points < MIN_POINTS) {
        errors.push({
            code:    COMPLETENESS_ERROR_CODES.TOO_FEW_POINTS,
            path:    "definition.points",
            minimum: MIN_POINTS,
        });
    }
    if (definition.justification_minimum_length_required) {
        if (!definition.just_required) {
            errors.push({
                code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
                path: "definition.justification_minimum_length_required",
            });
        }
        if (definition.min_just_length < MIN_JUSTIFICATION_LENGTH) {
            errors.push({
                code:    COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_TOO_SHORT,
                path:    "definition.min_just_length",
                minimum: MIN_JUSTIFICATION_LENGTH,
            });
        }
    }
    return errors;
}

/** The registry entry, before its schema is loaded (see registry.js). */
export const semanticDifferentialEntry = Object.freeze({
    type:             SEMANTIC_DIFFERENTIAL,
    definitionSchema: "semantic-differential/v1",
    schemaFile:       "semantic-differential/definition-v1.schema.json",
    rules:            semanticDifferentialRules,
    available:        true,
});
