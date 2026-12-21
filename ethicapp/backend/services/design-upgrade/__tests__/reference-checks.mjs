// The shape validation the upgrade tests check every converted document
// with: design validation on save (helpers/design-validation.js, #1325),
// which adds the key rules the design v2 schema cannot express (keys unique
// within the design, `prevPhasesResponse` naming earlier phases, and
// `contextItemKeys` naming items of the same phase) to the upgrade's default
// shape validation.
import { validateDesign } from "../../../helpers/design-validation.js";
import { keyRuleErrors } from "../../../helpers/design-key-rules.js";

/**
 * The key rule errors of a document of the right shape.
 * @param {object} document
 * @returns {Array<object>} Empty when valid.
 */
export function referenceErrors(document) {
    return keyRuleErrors(document);
}

/**
 * The shape errors design validation on save reports: the default shape
 * validation, then, on a document of the right shape, the key rules.
 * @param {object} document
 * @returns {Array<object>} Empty when valid.
 */
export function validateWithReferences(document) {
    return validateDesign(document).shapeErrors;
}

/**
 * A key generator that counts: UUID v4 strings whose last group is the count.
 */
export function counterKeys() {
    let count = 0;
    return () => {
        count += 1;
        return `00000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
    };
}
