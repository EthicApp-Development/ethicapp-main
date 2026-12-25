// The structural correction of a phase's item list (epic #1414, #1423).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    ADDED_ITEM_TYPE,
    addDraftItem,
    canAddDraftItem,
    canSubmitItemsChange,
    itemsDraft,
    moveDraftItem,
    phaseItemsChange,
    removeDraftItem,
} from "../phase-item-corrections.js";
import { isKey } from "../../../../../common/modules/item-keys.js";
import { itemLimitPerPhase } from "../../../../../common/modules/item-type-limits.js";

const DEFINITION = Object.freeze({
    q_text: "Q", l_pole: "L", r_pole: "R", points: 7, just_required: false,
    justification_minimum_length_required: false, min_just_length: 0,
});
const item = key => ({
    key, type: "semantic-differential", definitionSchema: "semantic-differential/v1",
    definition: { ...DEFINITION, q_text: key },
});

describe("phase item corrections", () => {
    it("edits a copy of the snapshot's items", () => {
        const snapshot = [item("a"), item("b")];
        const draft = itemsDraft(snapshot);
        draft[0].definition.q_text = "changed";
        assert.equal(snapshot[0].definition.q_text, "a");
        assert.deepEqual(itemsDraft(null), []);
    });

    it("adds new semantic differential questions with new keys, up to the type's limit", () => {
        const draft = itemsDraft([item("a")]);
        const added = addDraftItem(draft);
        assert.equal(added.type, ADDED_ITEM_TYPE);
        assert.equal(isKey(added.key), true);
        while (canAddDraftItem(draft)) {
            addDraftItem(draft);
        }
        assert.equal(draft.length, itemLimitPerPhase(ADDED_ITEM_TYPE));
        assert.equal(addDraftItem(draft), null);
    });

    it("removes and reorders", () => {
        const draft = itemsDraft([item("a"), item("b"), item("c")]);
        assert.equal(moveDraftItem(draft, 0, 1), true);
        assert.deepEqual(draft.map(entry => entry.key), ["b", "a", "c"]);
        assert.equal(moveDraftItem(draft, 2, 3), false);
        assert.equal(removeDraftItem(draft, 1).key, "a");
        assert.equal(removeDraftItem(draft, 5), null);
        assert.deepEqual(draft.map(entry => entry.key), ["b", "c"]);
    });

    it("describes what changed", () => {
        const before = [item("a"), item("b"), item("c")];
        assert.equal(phaseItemsChange(before, itemsDraft(before)).kind, "none");

        const reordered = itemsDraft(before);
        moveDraftItem(reordered, 0, 2);
        assert.deepEqual(phaseItemsChange(before, reordered),
            { kind: "structural", added: [], removed: [], reordered: true, changed: [] });

        const edited = itemsDraft(before);
        removeDraftItem(edited, 1);
        const added = addDraftItem(edited);
        const change = phaseItemsChange(before, edited);
        assert.equal(change.kind, "structural");
        assert.deepEqual(change.added, [added.key]);
        assert.deepEqual(change.removed, ["b"]);
        assert.equal(change.reordered, false, "removing an item does not reorder the others");

        const text = itemsDraft(before);
        text[0].definition.q_text = "Other words";
        assert.deepEqual(phaseItemsChange(before, text).changed, [{ key: "a", kind: "text" }]);
        assert.equal(phaseItemsChange(before, text).kind, "text");
    });

    it("sends only a change that keeps at least one item", () => {
        const before = [item("a")];
        assert.equal(canSubmitItemsChange(before, itemsDraft(before)), false);
        const emptied = itemsDraft(before);
        removeDraftItem(emptied, 0);
        assert.equal(canSubmitItemsChange(before, emptied), false);
        const grown = itemsDraft(before);
        addDraftItem(grown);
        assert.equal(canSubmitItemsChange(before, grown), true);
    });
});
