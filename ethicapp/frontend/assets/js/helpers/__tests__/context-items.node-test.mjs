// The items a phase's AI agents receive as context (#1329, epic #1321):
// `externalServices.contextItemKeys`, every item when missing or empty.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    canUnselectContextItem,
    contextItemChoices,
    forgetContextItem,
    isContextItemSelected,
    remapContextItems,
    selectedContextItemKeys,
    selectNewContextItem,
    setContextItemSelected,
} from "../context-items.js";
import { addItem, duplicateItemAt, removeItemAt } from "../phase-edition-helpers.js";

const A = "a6f1c2a0-5b3e-4f7a-9c8d-1e2f3a4b5c6d";
const B = "b6f1c2a0-5b3e-4f7a-9c8d-1e2f3a4b5c6d";
const C = "c6f1c2a0-5b3e-4f7a-9c8d-1e2f3a4b5c6d";

function item(key, qText = "", contentType) {
    const definition = { q_text: qText, l_pole: "", r_pole: "", points: 7,
        just_required: false, justification_minimum_length_required: false, min_just_length: 0 };
    if (contentType) {
        definition.q_text_content_type = contentType;
    }
    return { key, type: "semantic-differential", definitionSchema: "semantic-differential/v1",
        definition };
}

function phase(contextItemKeys) {
    const externalServices = { enabledServiceIds: ["svc"], configurations: {} };
    if (contextItemKeys !== undefined) {
        externalServices.contextItemKeys = contextItemKeys;
    }
    return { key: "f6f1c2a0-5b3e-4f7a-9c8d-1e2f3a4b5c6d", items: [item(A), item(B), item(C)],
        externalServices };
}

describe("context items (#1329)", () => {
    it("selects every item when the list is missing or empty", () => {
        for (const keys of [undefined, []]) {
            const target = phase(keys);
            assert.deepEqual(selectedContextItemKeys(target), [A, B, C]);
            assert.equal(isContextItemSelected(target, B), true);
        }
    });

    it("selects the listed items, in the phase's order", () => {
        const target = phase([C, A]);

        assert.deepEqual(selectedContextItemKeys(target), [A, C]);
        assert.equal(isContextItemSelected(target, B), false);
    });

    it("unselecting an item writes the others", () => {
        const target = phase();

        assert.equal(setContextItemSelected(target, B, false), true);

        assert.deepEqual(target.externalServices.contextItemKeys, [A, C]);
    });

    it("selecting every item removes the list", () => {
        const target = phase([A, C]);

        setContextItemSelected(target, B, true);

        assert.equal(Object.hasOwn(target.externalServices, "contextItemKeys"), false);
        assert.deepEqual(selectedContextItemKeys(target), [A, B, C]);
    });

    it("never unselects the last selected item, which would mean every item", () => {
        const target = phase([B]);

        assert.equal(canUnselectContextItem(target, B), false);
        assert.equal(canUnselectContextItem(target, A), true);
        assert.equal(setContextItemSelected(target, B, false), false);
        assert.deepEqual(target.externalServices.contextItemKeys, [B]);
    });

    it("ignores a key that is not an item of the phase", () => {
        const target = phase([A]);

        assert.equal(setContextItemSelected(target, "not-an-item", true), false);
        assert.deepEqual(target.externalServices.contextItemKeys, [A]);
    });

    it("selects a new item by default", () => {
        // One item, so a phase has room for two more (#1397).
        const listed = phase([A]);
        listed.items = [item(A)];
        const added = addItem(listed);
        assert.deepEqual(listed.externalServices.contextItemKeys, [A, added.key]);

        const copied = duplicateItemAt(listed, 0);
        assert.deepEqual(listed.externalServices.contextItemKeys, [A, added.key, copied.key]);

        const everyItem = phase();
        everyItem.items = [item(A)];
        assert.ok(addItem(everyItem));
        assert.equal(Object.hasOwn(everyItem.externalServices, "contextItemKeys"), false);
        selectNewContextItem(everyItem, A);
        assert.equal(Object.hasOwn(everyItem.externalServices, "contextItemKeys"), false);
    });

    it("forgets a deleted item, and a list left empty means every item", () => {
        const target = phase([A, B]);

        removeItemAt(target, 1);
        assert.deepEqual(target.externalServices.contextItemKeys, [A]);

        forgetContextItem(target, A);
        assert.equal(Object.hasOwn(target.externalServices, "contextItemKeys"), false);
        assert.deepEqual(selectedContextItemKeys(target), [A, C]);
    });

    it("rewrites a copied phase's list with the new item keys", () => {
        const target = phase([A, C]);
        const next = new Map([[A, "1"], [B, "2"], [C, "3"]]);

        remapContextItems(target, next);

        assert.deepEqual(target.externalServices.contextItemKeys, ["1", "3"]);
    });

    it("lists the phase's items as numbered plain-text choices", () => {
        const target = phase();
        target.items[0].definition.q_text = "**Should** Ana report?";
        target.items[0].definition.q_text_content_type = "text/markdown";
        target.items[1].definition.q_text = "x".repeat(120);

        const choices = contextItemChoices(target);

        assert.deepEqual(choices.map(choice => [choice.key, choice.number]), [[A, 1], [B, 2], [C, 3]]);
        assert.equal(choices[0].text, "Should Ana report?");
        assert.equal(choices[1].text.length, 80);
        assert.ok(choices[1].text.endsWith("…"));
        assert.equal(choices[2].text, "");
    });
});
