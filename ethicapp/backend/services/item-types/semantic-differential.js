import { itemLimitPerPhase } from "../../../common/modules/item-type-limits.js";
import { COMPLETENESS_ERROR_CODES } from "./item-type-errors.js";
import {
    SEMANTIC_DIFFERENTIAL_REPORT_COLUMNS,
    SEMANTIC_DIFFERENTIAL_RESPONSE_SCHEMA,
    normalizeSemanticDifferentialResponse,
    semanticDifferentialItemText,
    semanticDifferentialReportRow,
    semanticDifferentialResponseRules,
    semanticDifferentialStatistics,
} from "./semantic-differential-responses.js";

export const SEMANTIC_DIFFERENTIAL = "semantic-differential";

export const MIN_POINTS = 2;
// In words, as in v1 (ethicapp-v1.schema.json and the editor's
// MIN_JUSTIFICATION_WORDS).
export const MIN_JUSTIFICATION_LENGTH = 5;

const REQUIRED_TEXTS = ["q_text", "l_pole", "r_pole"];

/**
 * The completeness rules of a semantic differential definition, as
 * canonical-schemas/items/README.md lists them, from v1's conditional schema
 * rules and the editor's checks:
 *
 * - the question and both poles are written (not only whitespace);
 * - the scale has at least two points;
 * - without justification there is no minimum length: neither
 *   `justification_minimum_length_required` nor a `min_just_length` other
 *   than 0 (both reported as `minimum-length-without-justification`, at the
 *   field that breaks the rule);
 * - with justification and a required minimum length, that length is at least
 *   five words. Without justification this is not reported, so the errors
 *   never ask for a length of 5 and of 0 at once.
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
    if (!definition.just_required) {
        if (definition.justification_minimum_length_required) {
            errors.push({
                code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
                path: "definition.justification_minimum_length_required",
            });
        }
        if (definition.min_just_length !== 0) {
            errors.push({
                code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
                path: "definition.min_just_length",
            });
        }
    } else if (
        definition.justification_minimum_length_required
        && definition.min_just_length < MIN_JUSTIFICATION_LENGTH
    ) {
        errors.push({
            code:    COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_TOO_SHORT,
            path:    "definition.min_just_length",
            minimum: MIN_JUSTIFICATION_LENGTH,
        });
    }
    return errors;
}

/**
 * What a teacher may correct in a running activity without restarting the
 * phase (epic #1414): the wording of the question and of both poles. Every
 * other field is structural: the scale's points, the justification rules
 * (decision 3 of 2026-12-23, since earlier responses could break the new
 * rule) and `q_text_content_type`, since the same text reads differently as
 * Markdown. A missing content type means text/plain, so writing it out is no
 * change.
 */
export const SEMANTIC_DIFFERENTIAL_CORRECTIONS = Object.freeze({
    textFields: Object.freeze(["q_text", "l_pole", "r_pole"]),
    defaults:   Object.freeze({ q_text_content_type: "text/plain" }),
});

/**
 * The registry entry, before its schemas are loaded (see registry.js), with
 * the runtime of semantic-differential-responses.js (#1366) and its
 * corrections (epic #1414).
 */
export const semanticDifferentialEntry = Object.freeze({
    type:              SEMANTIC_DIFFERENTIAL,
    definitionSchema:  "semantic-differential/v1",
    rules:             semanticDifferentialRules,
    maxItemsPerPhase:  itemLimitPerPhase(SEMANTIC_DIFFERENTIAL),
    available:         true,
    corrections:       SEMANTIC_DIFFERENTIAL_CORRECTIONS,
    responseSchema:    SEMANTIC_DIFFERENTIAL_RESPONSE_SCHEMA,
    responseRules:     semanticDifferentialResponseRules,
    normalizeResponse: normalizeSemanticDifferentialResponse,
    statistics:        semanticDifferentialStatistics,
    itemText:          semanticDifferentialItemText,
    reportColumns:     SEMANTIC_DIFFERENTIAL_REPORT_COLUMNS,
    reportRow:         semanticDifferentialReportRow,
});
