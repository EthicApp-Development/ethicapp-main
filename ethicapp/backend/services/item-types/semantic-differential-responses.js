import { plainTextOf } from "../../helpers/rich-text-helper.js";
import { RESPONSE_ERROR_CODES } from "./item-type-errors.js";

// The runtime of a semantic differential item (#1366): the rules a response
// must meet beyond its schema, the statistics of a set of responses, and the
// item's columns of the responses report. Every function here receives a
// definition that matches `semantic-differential/v1` and, for responses,
// bodies that match `semantic-differential-response/v1`; the registry checks
// both before calling them.

export const SEMANTIC_DIFFERENTIAL_RESPONSE_SCHEMA = "semantic-differential-response/v1";

/**
 * A justification as the response stores it: trimmed, and null when nothing
 * is left, as the v1 route did (`normalizeText` in
 * controllers/activities/activities-student.js).
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizedJustification(value) {
    if (typeof value !== "string") {
        return null;
    }
    const text = value.trim();
    return text === "" ? null : text;
}

/**
 * The words of a justification: whitespace-separated runs, after trimming, as
 * the v1 route (`countWords`) and the student app count them.
 * @param {string} text
 * @returns {number}
 */
export function countWords(text) {
    return String(text).trim().split(/\s+/u).filter(Boolean).length;
}

/**
 * The minimum number of words of a justification: `min_just_length` when
 * `justification_minimum_length_required` is true, otherwise none (0). This
 * follows the v2 definition, where `min_just_length` means something only
 * with its flag (definition-v1.schema.json, and the completeness rules,
 * which ignore it without the flag). The v1 route applied `min_just_length`
 * whatever the flag said.
 * @param {object} definition
 * @returns {number}
 */
export function justificationMinimumWords(definition) {
    return definition.justification_minimum_length_required ? definition.min_just_length : 0;
}

/**
 * The rules a response must meet against its item's definition, once it
 * matches the response schema (which already refuses a value below 1, a
 * value that is not an integer and unknown properties):
 *
 * - the value is at most `points` (`value-out-of-scale`, with the scale's
 *   `minimum` and `maximum`);
 * - when `just_required`, a justification that is not empty once trimmed
 *   (`justification-required`);
 * - a justification, when there is one, has at least the minimum number of
 *   words (`justification-too-short`, with `minimum`). As in v1, the minimum
 *   applies to any justification given, required or not.
 *
 * @param {object} definition
 * @param {{ value: number, justification?: string }} body
 * @returns {Array<{code: string, path: string}>}
 */
export function semanticDifferentialResponseRules(definition, body) {
    const errors = [];
    if (body.value > definition.points) {
        errors.push({
            code:    RESPONSE_ERROR_CODES.VALUE_OUT_OF_SCALE,
            path:    "body.value",
            minimum: 1,
            maximum: definition.points,
        });
    }
    const justification = normalizedJustification(body.justification);
    if (justification === null) {
        if (definition.just_required) {
            errors.push({
                code: RESPONSE_ERROR_CODES.JUSTIFICATION_REQUIRED,
                path: "body.justification",
            });
        }
        return errors;
    }
    const minimum = justificationMinimumWords(definition);
    if (minimum > 0 && countWords(justification) < minimum) {
        errors.push({
            code: RESPONSE_ERROR_CODES.JUSTIFICATION_TOO_SHORT,
            path: "body.justification",
            minimum,
        });
    }
    return errors;
}

/**
 * The body to store for a valid response: the value, and the justification
 * trimmed, left out when it is empty.
 * @param {{ value: number, justification?: string }} body
 * @returns {{ value: number, justification?: string }}
 */
export function normalizeSemanticDifferentialResponse(body) {
    const justification = normalizedJustification(body.justification);
    return justification === null
        ? { value: body.value }
        : { value: body.value, justification };
}

function onScale(value, points) {
    return Number.isInteger(value) && value >= 1 && value <= points;
}

/**
 * The statistics of the responses to one semantic differential item. Pass
 * each participant's current response once (the latest iteration); a body
 * whose value is not on the scale is left out.
 *
 * - `count`: the responses counted;
 * - `completeCount`: those with a justification when the definition requires
 *   one, which is what `GET /phases/:id/stats` reports as `responses` for
 *   each question;
 * - `distribution`: how many responses picked each point, from 1 to `points`;
 * - `mean`, `standardDeviation` (population) and `coefficientOfVariation`
 *   (standard deviation over mean), as the dashboard's group statistics
 *   compute them (ethicapp/frontend/assets/js/helpers/group-phase-statistics.js),
 *   unrounded; null without responses.
 *
 * @param {object} definition
 * @param {Array<{ value: number, justification?: string }>} responses
 */
export function semanticDifferentialStatistics(definition, responses) {
    const points = definition.points;
    const counted = (responses ?? []).filter(body => onScale(body?.value, points));
    const distribution = Array.from({ length: points }, (_, index) => ({
        value: index + 1,
        count: 0,
    }));
    for (const { value } of counted) {
        distribution[value - 1].count += 1;
    }
    const completeCount = definition.just_required
        ? counted.filter(body => normalizedJustification(body.justification) !== null).length
        : counted.length;

    if (counted.length === 0) {
        return {
            count:                  0,
            completeCount:          0,
            distribution,
            mean:                   null,
            standardDeviation:      null,
            coefficientOfVariation: null,
        };
    }
    const mean = counted.reduce((sum, { value }) => sum + value, 0) / counted.length;
    const variance = counted.reduce((sum, { value }) => sum + (value - mean) ** 2, 0)
        / counted.length;
    const standardDeviation = Math.sqrt(variance);
    return {
        count:                  counted.length,
        completeCount,
        distribution,
        mean,
        standardDeviation,
        coefficientOfVariation: standardDeviation / mean,
    };
}

/**
 * The item's text as the reports show it (#1375): the question as plain text,
 * Markdown rendered (#768). The responses report puts it in its common
 * `item_text` column, so the item's own columns below do not repeat it.
 * @param {object} definition
 * @returns {string}
 */
export function semanticDifferentialItemText(definition) {
    return plainTextOf(definition.q_text, definition.q_text_content_type);
}

/**
 * The item's columns of the responses CSV, in order, after the report's
 * common columns (controllers/activities/report-query-builders.js), which
 * hold the response, participant, phase and item, with the item's text
 * (semanticDifferentialItemText()).
 */
export const SEMANTIC_DIFFERENTIAL_REPORT_COLUMNS = Object.freeze([
    "left_pole",
    "right_pole",
    "max_scale_range",
    "selected_value",
    "comment",
]);

/**
 * One response's values of SEMANTIC_DIFFERENTIAL_REPORT_COLUMNS: the poles,
 * the number of points, the value picked and the justification (null when
 * there is none).
 * @param {object} definition
 * @param {{ value: number, justification?: string }} body
 */
export function semanticDifferentialReportRow(definition, body) {
    return {
        left_pole:       definition.l_pole,
        right_pole:      definition.r_pole,
        max_scale_range: definition.points,
        selected_value:  body?.value ?? null,
        comment:         normalizedJustification(body?.justification),
    };
}
