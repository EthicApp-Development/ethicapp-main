// How the design editor edits a semantic differential definition (#1329,
// #1558): the scale's points, the blank texts it marks, and how the
// justification settings stay consistent. The AngularJS `sd-item-editor`
// component and the React design editor (epic #1505) both use these, so the
// two store the same definition for the same edits
// (canonical-schemas/items/semantic-differential/definition-v1.schema.json).
import {
    MIN_JUSTIFICATION_LENGTH,
} from "../../../../common/modules/design-templates/sd.template.js";

/** The fewest and most points the editor's scale buttons reach. */
export const SD_SCALE_POINTS = Object.freeze({ MIN: 2, MAX: 10 });

/**
 * The scale's values, 1 to `points`; none when `points` is not an integer.
 * @param {unknown} points
 * @returns {number[]}
 */
export function scaleOptions(points) {
    return Array.from({ length: Number.isInteger(points) ? points : 0 }, (_, i) => i + 1);
}

/** One point more, up to the maximum. */
export function addScaleTick(points) {
    return Math.min(SD_SCALE_POINTS.MAX, points + 1);
}

/** One point fewer, down to the minimum. */
export function removeScaleTick(points) {
    return Math.max(SD_SCALE_POINTS.MIN, points - 1);
}

/** Whether a text is missing or only whitespace, as the editor marks it. */
export function isBlankText(value) {
    return typeof value !== "string" || value.trim() === "";
}

/**
 * Whether the definition asks for a minimum justification length shorter
 * than five words (or one that is not a whole number).
 * @param {object} definition
 * @returns {boolean}
 */
export function isMinimumLengthTooShort(definition) {
    return Boolean(definition?.just_required
        && definition.justification_minimum_length_required
        && (!Number.isInteger(definition.min_just_length)
            || definition.min_just_length < MIN_JUSTIFICATION_LENGTH));
}

/**
 * The definition with its justification settings made consistent, after one
 * of them changed: without justification there is no minimum length; with
 * one, a minimum length that is off is 0, and one that is on but not a whole
 * number (an invalid entry) becomes five words. A minimum length that is on
 * keeps any whole number, 0 included: the server reports one under five
 * words as incomplete. Returns a copy.
 * @param {object} definition
 * @returns {object}
 */
export function normalizeJustificationSettings(definition) {
    const normalized = { ...definition };
    if (!normalized.just_required) {
        normalized.justification_minimum_length_required = false;
        normalized.min_just_length = 0;
        return normalized;
    }
    if (normalized.justification_minimum_length_required
        && !Number.isInteger(normalized.min_just_length)) {
        normalized.min_just_length = MIN_JUSTIFICATION_LENGTH;
    }
    if (!normalized.justification_minimum_length_required) {
        normalized.min_just_length = 0;
    }
    return normalized;
}
