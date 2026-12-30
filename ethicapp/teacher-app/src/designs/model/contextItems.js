// The items of a phase that its AI services' agents receive as context
// (roadmap #1294 decision 6, epic #1321, #1329):
// `phase.externalServices.contextItemKeys`, keys of items of the same phase.
// A missing or empty list means every item of the phase
// (canonical-schemas/design/README.md), so the editor never stores an empty
// list to mean "none": the designer keeps at least one item selected.
//
// A new item is selected by default: it joins an explicit list, and a phase
// without a list already gives the agents every item. When every item is
// selected the list is removed, so the phase reads "every item" again.
import { toPlainText } from "@ethicapp/shared/rich-text/richText.js";

const LABEL_LENGTH = 80;

function itemsOf(phase) {
    return Array.isArray(phase?.items) ? phase.items : [];
}

function storedKeys(phase) {
    const keys = phase?.externalServices?.contextItemKeys;
    return Array.isArray(keys) ? keys : [];
}

// Whether the phase gives its agents every item: no list, or an empty one.
function selectsEveryItem(phase) {
    return storedKeys(phase).length === 0;
}

function writeKeys(phase, keys) {
    if (!phase.externalServices || typeof phase.externalServices !== "object") {
        phase.externalServices = { enabledServiceIds: [], configurations: {} };
    }
    const itemKeys = itemsOf(phase).map(item => item.key);
    const selected = itemKeys.filter(key => keys.includes(key));
    if (selected.length === 0 || selected.length === itemKeys.length) {
        delete phase.externalServices.contextItemKeys;
        return;
    }
    phase.externalServices.contextItemKeys = selected;
}

/**
 * Whether the agents of the phase receive the item.
 * @param {object} phase
 * @param {string} itemKey
 * @returns {boolean}
 */
export function isContextItemSelected(phase, itemKey) {
    return selectsEveryItem(phase) || storedKeys(phase).includes(itemKey);
}

/**
 * The keys of the items the agents receive, in the phase's order.
 * @param {object} phase
 * @returns {string[]}
 */
export function selectedContextItemKeys(phase) {
    return itemsOf(phase)
        .map(item => item.key)
        .filter(key => isContextItemSelected(phase, key));
}

/**
 * Whether the designer may unselect the item: not when it is the only item
 * selected, since an empty list would mean every item.
 */
export function canUnselectContextItem(phase, itemKey) {
    const selected = selectedContextItemKeys(phase);
    return !(selected.length === 1 && selected[0] === itemKey);
}

/**
 * Selects or unselects an item. Unselecting the only selected item is
 * refused.
 * @returns {boolean} whether the selection changed as asked
 */
export function setContextItemSelected(phase, itemKey, selected) {
    if (!itemsOf(phase).some(item => item.key === itemKey)) {
        return false;
    }
    const current = selectedContextItemKeys(phase);
    if (selected) {
        writeKeys(phase, [...current, itemKey]);
        return true;
    }
    if (!canUnselectContextItem(phase, itemKey)) {
        return false;
    }
    writeKeys(phase, current.filter(key => key !== itemKey));
    return true;
}

/**
 * Adds a new item of the phase to an explicit list, so it is selected by
 * default. Call it once the item is in the phase.
 */
export function selectNewContextItem(phase, itemKey) {
    if (!selectsEveryItem(phase)) {
        phase.externalServices.contextItemKeys = [...storedKeys(phase), itemKey];
    }
}

/**
 * Removes a deleted item's key from the list. A list left empty is removed,
 * and the phase gives its agents every remaining item.
 */
export function forgetContextItem(phase, itemKey) {
    if (selectsEveryItem(phase)) {
        return;
    }
    const keys = storedKeys(phase).filter(key => key !== itemKey);
    if (keys.length === 0) {
        delete phase.externalServices.contextItemKeys;
    } else {
        phase.externalServices.contextItemKeys = keys;
    }
}

/**
 * Rewrites the list of a copied phase with its new item keys.
 * @param {object} phase the copy
 * @param {Map<string, string>} newKeys old item key to new item key
 */
export function remapContextItems(phase, newKeys) {
    if (selectsEveryItem(phase)) {
        return;
    }
    phase.externalServices.contextItemKeys = storedKeys(phase)
        .map(key => newKeys.get(key))
        .filter(key => typeof key === "string");
}

/**
 * The picker's choices: one per item of the phase, numbered as the editor
 * numbers them, with a plain-text excerpt of the question.
 * @returns {Array<{ key: string, number: number, text: string }>}
 */
export function contextItemChoices(phase) {
    return itemsOf(phase).map((item, index) => {
        const definition = item?.definition ?? {};
        const plain = toPlainText(definition.q_text, definition.q_text_content_type)
            .replace(/\s+/gu, " ")
            .trim();
        return {
            key:    item.key,
            number: index + 1,
            text:   plain.length > LABEL_LENGTH ? `${plain.slice(0, LABEL_LENGTH - 1)}…` : plain,
        };
    });
}
