import { isKey } from "../../../common/modules/item-keys.js";
import { itemLimitPerPhase } from "../../../common/modules/item-type-limits.js";
import { plainTextOf } from "../../helpers/rich-text-helper.js";
import { COMPLETENESS_ERROR_CODES } from "./item-type-errors.js";

export const RANKABLE_LIST = "rankable-list";

export const MIN_ELEMENTS = 2;

/**
 * The completeness rules of a rankable list definition:
 *
 * - at least two elements;
 * - every element has a name (not only whitespace);
 * - an element justifies its order only if it requires a justification;
 * - every element key is a key (see item-keys.js) and no two elements share
 *   one. A repeated key is reported at each element after the first.
 *
 * Runs only on a definition that matches `rankable-list/v1`. Should that
 * schema already constrain the key format, the `invalid-key` rule never fires
 * here and a malformed key is a shape error instead.
 * @param {object} definition
 * @returns {Array<{code: string, path: string}>}
 */
export function rankableListRules(definition) {
    const errors = [];
    const { elements } = definition;
    if (elements.length < MIN_ELEMENTS) {
        errors.push({
            code:    COMPLETENESS_ERROR_CODES.TOO_FEW_ELEMENTS,
            path:    "definition.elements",
            minimum: MIN_ELEMENTS,
        });
    }
    const seenKeys = new Set();
    elements.forEach((element, index) => {
        const path = `definition.elements.${index}`;
        if (element.name.trim() === "") {
            errors.push({ code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: `${path}.name` });
        }
        if (element.justify_order && !element.just_required) {
            errors.push({
                code: COMPLETENESS_ERROR_CODES.JUSTIFY_ORDER_WITHOUT_JUSTIFICATION,
                path: `${path}.justify_order`,
            });
        }
        if (!isKey(element.key)) {
            errors.push({ code: COMPLETENESS_ERROR_CODES.INVALID_KEY, path: `${path}.key` });
        } else if (seenKeys.has(element.key)) {
            errors.push({ code: COMPLETENESS_ERROR_CODES.DUPLICATE_KEY, path: `${path}.key` });
        }
        seenKeys.add(element.key);
    });
    return errors;
}

/**
 * The item's text as the reports show it (#1375): the prompt above the list
 * as plain text (Markdown rendered, #768), or "" when the definition has
 * none. The registry's itemText() refuses the type while it is unavailable;
 * the rankable list epic reports its responses with it.
 * @param {object} definition
 * @returns {string}
 */
export function rankableListItemText(definition) {
    return typeof definition.q_text === "string"
        ? plainTextOf(definition.q_text, definition.q_text_content_type)
        : "";
}

/**
 * The registry entry, before its schema is loaded (see registry.js). Not
 * available until the rankable list epic (decision D): converted ranking
 * designs are saved and kept, but the editor and launch refuse them. It has
 * no response schema and no runtime yet, so the registry's runtime functions
 * refuse it as `unavailable-type` (#1366).
 *
 * It accepts no corrections (`corrections: null`, epic #1414) until the
 * rankable list epic decides which of its fields are text.
 */
export const rankableListEntry = Object.freeze({
    type:             RANKABLE_LIST,
    definitionSchema: "rankable-list/v1",
    rules:            rankableListRules,
    maxItemsPerPhase: itemLimitPerPhase(RANKABLE_LIST),
    available:        false,
    corrections:      null,
    responseSchema:   null,
    itemText:         rankableListItemText,
});
