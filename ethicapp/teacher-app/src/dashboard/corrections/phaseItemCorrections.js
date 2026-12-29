// The structural correction of a phase's item list from the dashboard (epic
// #1414, #1423): questions added, removed and reordered, on a copy of the
// snapshot phase's items that becomes the body of
// PUT /activities/:session_id/phases/:phase_id/items.
//
// Unlike the design editor (helpers/phase-edition-helpers.js), nothing here
// touches the phase's AI service context items: a correction may change only
// the items (wave 3 contract 12). The server drops a removed item's key from
// the context items itself, and an added item does not join them.
//
// Plain ES module with no AngularJS.

import { fitsAnotherItemOfType } from "@ethicapp/common/item-type-limits.js";
import {
    SEMANTIC_DIFFERENTIAL_TYPE,
    newSemanticDifferentialItem,
} from "@ethicapp/common/design-templates/sd.template.js";
import { classifyDefinitionChange } from "@ethicapp/teacher-helpers/item-corrections.js";

/** The type of the questions a correction adds, as the design editor adds. */
export const ADDED_ITEM_TYPE = SEMANTIC_DIFFERENTIAL_TYPE;

/**
 * A copy of the snapshot phase's items to edit.
 * @param {Array<Object>} snapshotItems
 * @returns {Array<Object>}
 */
export function itemsDraft(snapshotItems) {
    return (Array.isArray(snapshotItems) ? snapshotItems : [])
        .filter(item => item && typeof item === "object")
        .map(item => structuredClone(item));
}

/** Whether the phase has room for one more question of ADDED_ITEM_TYPE. */
export function canAddDraftItem(draft) {
    return fitsAnotherItemOfType({ items: Array.isArray(draft) ? draft : [] }, ADDED_ITEM_TYPE);
}

/**
 * Adds a new question at the end, with a new key, and returns it; null when
 * the phase holds the limit of its type.
 */
export function addDraftItem(draft) {
    if (!Array.isArray(draft) || !canAddDraftItem(draft)) {
        return null;
    }
    const item = newSemanticDifferentialItem();
    draft.push(item);
    return item;
}

/** Removes the item at `index` and returns it, or null. */
export function removeDraftItem(draft, index) {
    if (!Array.isArray(draft) || !Number.isInteger(index) || index < 0 || index >= draft.length) {
        return null;
    }
    return draft.splice(index, 1)[0];
}

/** Swaps the item at `fromIndex` with the one at `toIndex`. */
export function moveDraftItem(draft, fromIndex, toIndex) {
    if (!Array.isArray(draft) || fromIndex === toIndex || !draft[fromIndex] || !draft[toIndex]) {
        return false;
    }
    [draft[fromIndex], draft[toIndex]] = [draft[toIndex], draft[fromIndex]];
    return true;
}

function keysOf(items) {
    return (Array.isArray(items) ? items : []).map(item => item?.key);
}

/**
 * How the edited list differs from the phase's items: the keys added and
 * removed, whether the kept items changed order, and the kept items whose
 * definitions changed with their kind. `kind` is "structural" when items
 * were added, removed or reordered, or a definition changed structurally;
 * "text" when only texts changed; else "none".
 *
 * @param {Array<Object>} before The snapshot phase's items.
 * @param {Array<Object>} after The edited list.
 * @returns {{ kind: "none"|"text"|"structural", added: string[],
 *   removed: string[], reordered: boolean,
 *   changed: Array<{ key: string, kind: string }> }}
 */
export function phaseItemsChange(before, after) {
    const beforeKeys = keysOf(before);
    const afterKeys = keysOf(after);
    const added = afterKeys.filter(key => !beforeKeys.includes(key));
    const removed = beforeKeys.filter(key => !afterKeys.includes(key));
    const keptBefore = beforeKeys.filter(key => afterKeys.includes(key));
    const keptAfter = afterKeys.filter(key => beforeKeys.includes(key));
    const reordered = keptBefore.some((key, index) => key !== keptAfter[index]);

    const changed = (Array.isArray(after) ? after : [])
        .filter(item => beforeKeys.includes(item?.key))
        .map(item => {
            const previous = before.find(candidate => candidate?.key === item.key);
            const change = classifyDefinitionChange(item.type, previous?.definition,
                item.definition);
            const typeChanged = previous?.type !== item.type
                || previous?.definitionSchema !== item.definitionSchema;
            return { key: item.key, kind: typeChanged ? "structural" : change.kind };
        })
        .filter(entry => entry.kind !== "none");

    let kind = "none";
    if (added.length > 0 || removed.length > 0 || reordered
        || changed.some(entry => entry.kind === "structural")) {
        kind = "structural";
    } else if (changed.length > 0) {
        kind = "text";
    }
    return { kind, added, removed, reordered, changed };
}

/**
 * Whether the edited list can be sent: it changes something and keeps at
 * least one item (a phase without items is not a valid design).
 * @param {Array<Object>} before
 * @param {Array<Object>} after
 */
export function canSubmitItemsChange(before, after) {
    return Array.isArray(after) && after.length > 0
        && phaseItemsChange(before, after).kind !== "none";
}
