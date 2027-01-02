import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    CORRECTION_ERROR_CODES,
    DEFAULT_ITEM_SCHEMA_ROOT,
    RANKABLE_LIST,
    RUNTIME_ERROR_CODES,
    SEMANTIC_DIFFERENTIAL,
    createItemTypeRegistry,
} from "../../item-types/index.js";
import {
    PHASE_CORRECTION_ERROR_CODES,
    PHASE_TEXT_FIELDS,
    classifyPhaseChange,
} from "../phase-corrections.js";

// The phase-level classifier of corrections (epic #1414, #1416), with the
// item type registry over the canonical schemas.
const registry = createItemTypeRegistry({ schemaRoot: DEFAULT_ITEM_SCHEMA_ROOT });

const PHASE_KEY = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const KEY_A = "0b8f3c52-4a1e-4c6b-9d2a-7e5f1a3b9c0d";
const KEY_B = "5d2e8a71-3c4f-4b9e-8a1d-2f6c7b0e9d13";
const KEY_C = "9a7c1e3f-6b2d-4e8a-b5c9-0d1f2e3a4b5c";
const KEY_D = "2e4f6a8b-1c3d-4e5f-a7b9-c1d3e5f7a9b1";

function sdItem(key, overrides = {}) {
    return {
        key,
        type:             SEMANTIC_DIFFERENTIAL,
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:                                `Question ${key.slice(0, 4)}`,
            q_text_content_type:                   "text/plain",
            l_pole:                                "Unfair",
            r_pole:                                "Fair",
            points:                                7,
            just_required:                         true,
            justification_minimum_length_required: true,
            min_just_length:                       5,
            ...overrides,
        },
    };
}

function phase(overrides = {}) {
    return {
        key:                     PHASE_KEY,
        mode:                    "individual",
        chat:                    false,
        anonymous:               true,
        stdntAmount:             3,
        grouping_algorithm:      null,
        instructions:            "Answer each question.",
        instructionsContentType: "text/plain",
        prevPhasesResponse:      [],
        items:                   [sdItem(KEY_A), sdItem(KEY_B), sdItem(KEY_C)],
        ...overrides,
    };
}

function classify(after, before = phase()) {
    return classifyPhaseChange(before, after, { registry });
}

const NO_ITEM_CHANGES = Object.freeze({ added: [], removed: [], reordered: false, changed: [] });

// A copy of an object without one property.
function omit(object, field) {
    const copy = { ...object };
    delete copy[field];
    return copy;
}

function codesAndPaths(refusals) {
    return refusals.map(({ code, path }) => ({ code, path }));
}

describe("classifyPhaseChange: none and text (#1416)", () => {
    it("names instructions, their content type and whether the phase has them as text fields", () => {
        assert.deepEqual([...PHASE_TEXT_FIELDS],
            ["instructions", "instructionsContentType", "hasInstructions"]);
    });

    it("classifies the same phase as none, whatever the key order", () => {
        const reversed = Object.fromEntries(Object.entries(phase()).reverse());
        for (const after of [phase(), reversed]) {
            assert.deepEqual(classify(after), {
                kind:          "none",
                changedFields: [],
                refusedFields: [],
                refusals:      [],
                items:         NO_ITEM_CHANGES,
            });
        }
    });

    it("treats a missing content type as text/plain, for instructions and items", () => {
        const withoutType = omit(phase(), "instructionsContentType");
        const definition = omit(sdItem(KEY_A).definition, "q_text_content_type");
        withoutType.items = [{ ...sdItem(KEY_A), definition }, sdItem(KEY_B), sdItem(KEY_C)];
        assert.equal(classify(withoutType).kind, "none");
        assert.equal(classifyPhaseChange(withoutType, phase(), { registry }).kind, "none");
    });

    it("classifies a change of instructions only as text", () => {
        assert.deepEqual(classify(phase({ instructions: "Answer every question." })), {
            kind:          "text",
            changedFields: ["instructions"],
            refusedFields: [],
            refusals:      [],
            items:         NO_ITEM_CHANGES,
        });
    });

    it("classifies a change of the instructions' content type as text", () => {
        const result = classify(phase({ instructionsContentType: "text/markdown" }));
        assert.equal(result.kind, "text");
        assert.deepEqual(result.changedFields, ["instructionsContentType"]);
    });

    it("classifies turning the instructions off or on as text (#1491)", () => {
        const off = classify(phase({ hasInstructions: false }));
        assert.equal(off.kind, "text");
        assert.deepEqual(off.changedFields, ["hasInstructions"]);
        assert.deepEqual(off.refusedFields, []);
        const on = classifyPhaseChange(phase({ hasInstructions: false }), phase(), { registry });
        assert.equal(on.kind, "text");
        assert.deepEqual(on.changedFields, ["hasInstructions"]);
    });

    it("treats a missing hasInstructions as true (#1491)", () => {
        assert.equal(classify(phase({ hasInstructions: true })).kind, "none");
        assert.equal(classifyPhaseChange(phase({ hasInstructions: true }), phase(), { registry }).kind,
            "none");
    });

    it("classifies a text correction of an item as text, through the item's type", () => {
        const items = [sdItem(KEY_A), sdItem(KEY_B, { q_text: "Corrected" }), sdItem(KEY_C)];
        assert.deepEqual(classify(phase({ items })), {
            kind:          "text",
            changedFields: ["items"],
            refusedFields: [],
            refusals:      [],
            items:         {
                added:     [],
                removed:   [],
                reordered: false,
                changed:   [{ key: KEY_B, kind: "text", changedFields: ["q_text"] }],
            },
        });
    });

    it("classifies instructions and item text together as text", () => {
        const items = [sdItem(KEY_A, { l_pole: "Very unfair" }), sdItem(KEY_B), sdItem(KEY_C)];
        const result = classify(phase({ instructions: "New", items }));
        assert.equal(result.kind, "text");
        assert.deepEqual(result.changedFields, ["instructions", "items"]);
    });
});

describe("classifyPhaseChange: structural (#1416)", () => {
    it("classifies one structural item as structural, alongside text items", () => {
        const items = [
            sdItem(KEY_A, { q_text: "Corrected" }),
            sdItem(KEY_B, { points: 5 }),
            sdItem(KEY_C),
        ];
        const result = classify(phase({ items }));
        assert.equal(result.kind, "structural");
        assert.deepEqual(result.items.changed, [
            { key: KEY_A, kind: "text", changedFields: ["q_text"] },
            { key: KEY_B, kind: "structural", changedFields: ["points"] },
        ]);
    });

    it("classifies a change of the justification rules as structural (decision 3)", () => {
        const items = [sdItem(KEY_A, { min_just_length: 8 }), sdItem(KEY_B), sdItem(KEY_C)];
        assert.equal(classify(phase({ items })).kind, "structural");
    });

    it("classifies an added item as structural", () => {
        const result = classify(phase({
            items: [sdItem(KEY_A), sdItem(KEY_D), sdItem(KEY_B), sdItem(KEY_C)],
        }));
        assert.equal(result.kind, "structural");
        assert.deepEqual(result.changedFields, ["items"]);
        assert.deepEqual(result.items, { ...NO_ITEM_CHANGES, added: [KEY_D] });
    });

    it("classifies a removed item as structural", () => {
        const result = classify(phase({ items: [sdItem(KEY_A), sdItem(KEY_C)] }));
        assert.equal(result.kind, "structural");
        assert.deepEqual(result.items, { ...NO_ITEM_CHANGES, removed: [KEY_B] });
    });

    it("classifies reordered items as structural", () => {
        const result = classify(phase({ items: [sdItem(KEY_C), sdItem(KEY_A), sdItem(KEY_B)] }));
        assert.equal(result.kind, "structural");
        assert.deepEqual(result.items, { ...NO_ITEM_CHANGES, reordered: true });
    });

    it("does not count the items after a removed one as reordered", () => {
        const result = classify(phase({ items: [sdItem(KEY_B), sdItem(KEY_C)] }));
        assert.deepEqual(result.items, { ...NO_ITEM_CHANGES, removed: [KEY_A] });
    });

    it("classifies an item replaced by a different one at its position as removed and added", () => {
        const items = [sdItem(KEY_A), sdItem(KEY_D, { q_text: "Another question" }), sdItem(KEY_C)];
        const result = classify(phase({ items }));
        assert.equal(result.kind, "structural");
        assert.deepEqual(result.items, { ...NO_ITEM_CHANGES, added: [KEY_D], removed: [KEY_B] });
    });
});

describe("classifyPhaseChange: refused (#1416)", () => {
    it("refuses an item that kept its content at the same position under a new key", () => {
        const renamed = { ...sdItem(KEY_B), key: KEY_D };
        const result = classify(phase({ items: [sdItem(KEY_A), renamed, sdItem(KEY_C)] }));
        assert.equal(result.kind, "refused");
        assert.deepEqual(result.refusals, [{
            code:     PHASE_CORRECTION_ERROR_CODES.ITEM_KEY_CHANGED,
            path:     "items.1.key",
            expected: KEY_B,
        }]);
        assert.deepEqual(result.items.added, []);
        assert.deepEqual(result.items.removed, []);
        assert.deepEqual(result.changedFields, ["items"]);
    });

    it("refuses a changed item type or definition schema for the same key", () => {
        const items = [
            { ...sdItem(KEY_A), type: RANKABLE_LIST },
            { ...sdItem(KEY_B), definitionSchema: "semantic-differential/v2" },
            sdItem(KEY_C),
        ];
        const result = classify(phase({ items }));
        assert.equal(result.kind, "refused");
        assert.deepEqual(result.refusals, [
            {
                code:     CORRECTION_ERROR_CODES.ITEM_TYPE_CHANGED,
                path:     "items.0.type",
                expected: SEMANTIC_DIFFERENTIAL,
            },
            {
                code:     CORRECTION_ERROR_CODES.DEFINITION_SCHEMA_CHANGED,
                path:     "items.1.definitionSchema",
                expected: "semantic-differential/v1",
            },
        ]);
        assert.deepEqual(result.items.changed, []);
    });

    for (const [field, value] of [
        ["mode", "team"],
        ["chat", true],
        ["anonymous", false],
        ["stdntAmount", 4],
        ["grouping_algorithm", "random"],
        ["prevPhasesResponse", [KEY_D]],
        ["durationMinutes", 10],
        ["externalServices", { enabledServiceIds: ["tutor"] }],
    ]) {
        it(`refuses a change of the phase setting ${field}`, () => {
            const result = classify(phase({ [field]: value }));
            assert.equal(result.kind, "refused");
            assert.deepEqual(result.refusedFields, [field]);
            assert.deepEqual(result.refusals, [{
                code: PHASE_CORRECTION_ERROR_CODES.SETTING_NOT_CORRECTABLE,
                path: field,
            }]);
        });
    }

    it("refuses a removed setting, and lists every refused setting with the text changes", () => {
        const withoutDuration = omit(phase({ durationMinutes: 15 }), "durationMinutes");
        assert.deepEqual(
            classify(withoutDuration, phase({ durationMinutes: 15 })).refusedFields,
            ["durationMinutes"],
        );
        const result = classify(phase({ instructions: "New", chat: true, mode: "team" }));
        assert.equal(result.kind, "refused");
        assert.deepEqual(result.changedFields, ["chat", "instructions", "mode"]);
        assert.deepEqual(result.refusedFields, ["chat", "mode"]);
    });

    it("refuses a changed phase key", () => {
        const result = classify(phase({ key: KEY_D }));
        assert.equal(result.kind, "refused");
        assert.deepEqual(result.refusedFields, []);
        assert.deepEqual(result.refusals, [{
            code:     PHASE_CORRECTION_ERROR_CODES.PHASE_KEY_CHANGED,
            path:     "key",
            expected: PHASE_KEY,
        }]);
    });

    it("refuses a change of an item field other than its definition", () => {
        const items = [{ ...sdItem(KEY_A), note: "x" }, sdItem(KEY_B), sdItem(KEY_C)];
        assert.deepEqual(codesAndPaths(classify(phase({ items })).refusals), [
            { code: PHASE_CORRECTION_ERROR_CODES.ITEM_FIELD_NOT_CORRECTABLE, path: "items.0.note" },
        ]);
    });

    it("refuses a changed definition of an unknown or unavailable type at the item's path", () => {
        const unknown = { ...sdItem(KEY_A), type: "ranking" };
        const before = phase({ items: [unknown, sdItem(KEY_B)] });
        const after = phase({
            items: [{ ...unknown, definition: { ...unknown.definition, q_text: "New" } }, sdItem(KEY_B)],
        });
        assert.deepEqual(codesAndPaths(classify(after, before).refusals), [
            { code: RUNTIME_ERROR_CODES.UNKNOWN_TYPE, path: "items.0.type" },
        ]);

        const rankable = {
            key:              KEY_A,
            type:             RANKABLE_LIST,
            definitionSchema: "rankable-list/v1",
            definition:       { elements: [] },
        };
        const changed = { ...rankable, definition: { elements: [], q_text: "Rank them" } };
        assert.deepEqual(
            codesAndPaths(classify(phase({ items: [changed] }), phase({ items: [rankable] })).refusals),
            [{ code: RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE, path: "items.0.type" }],
        );
        // Unchanged items are not classified, whatever their type.
        assert.equal(classify(phase({ items: [rankable] }), phase({ items: [rankable] })).kind, "none");
    });

    it("refuses phases that are not objects, items that are not an array or lack a key", () => {
        assert.deepEqual(codesAndPaths(classify(null, [])
            .refusals), [
            { code: PHASE_CORRECTION_ERROR_CODES.INVALID_PHASE, path: "before" },
            { code: PHASE_CORRECTION_ERROR_CODES.INVALID_PHASE, path: "" },
        ]);
        assert.deepEqual(codesAndPaths(classify(phase({ items: undefined })).refusals), [
            { code: PHASE_CORRECTION_ERROR_CODES.INVALID_PHASE, path: "" },
        ]);
        const result = classify(phase({ items: [sdItem(KEY_A), null, { type: SEMANTIC_DIFFERENTIAL }] }));
        assert.equal(result.kind, "refused");
        assert.deepEqual(codesAndPaths(result.refusals), [
            { code: PHASE_CORRECTION_ERROR_CODES.INVALID_ITEM, path: "items.1" },
            { code: PHASE_CORRECTION_ERROR_CODES.INVALID_ITEM, path: "items.2" },
        ]);
        assert.deepEqual(result.items, NO_ITEM_CHANGES);
    });

    it("refuses repeated item keys on either side", () => {
        assert.deepEqual(
            codesAndPaths(classify(phase({ items: [sdItem(KEY_A), sdItem(KEY_A)] })).refusals),
            [{ code: PHASE_CORRECTION_ERROR_CODES.DUPLICATE_ITEM_KEY, path: "items.1.key" }],
        );
        assert.deepEqual(
            codesAndPaths(classify(phase(), phase({ items: [sdItem(KEY_B), sdItem(KEY_B)] })).refusals),
            [{ code: PHASE_CORRECTION_ERROR_CODES.DUPLICATE_ITEM_KEY, path: "before.items.1.key" }],
        );
    });
});

describe("classifyPhaseChange: registry delegation (#1416)", () => {
    it("asks the registry about each matched item whose definition changed, and only those", () => {
        const calls = [];
        const fakeRegistry = {
            classifyDefinitionChange(type, before, after) {
                calls.push({ type, before: before.q_text, after: after.q_text });
                return { kind: "structural", changedFields: ["q_text"] };
            },
        };
        const items = [sdItem(KEY_A), sdItem(KEY_B, { q_text: "Corrected" }), sdItem(KEY_C)];
        const result = classifyPhaseChange(phase(), phase({ items }), { registry: fakeRegistry });
        assert.deepEqual(calls, [{
            type:   SEMANTIC_DIFFERENTIAL,
            before: sdItem(KEY_B).definition.q_text,
            after:  "Corrected",
        }]);
        assert.equal(result.kind, "structural");
    });

    it("lets an error other than the registry's through", () => {
        const fakeRegistry = {
            classifyDefinitionChange() {
                throw new TypeError("boom");
            },
        };
        const items = [sdItem(KEY_A, { q_text: "Corrected" }), sdItem(KEY_B), sdItem(KEY_C)];
        assert.throws(
            () => classifyPhaseChange(phase(), phase({ items }), { registry: fakeRegistry }),
            TypeError,
        );
    });

    it("uses the default registry when none is given", () => {
        const items = [sdItem(KEY_A, { r_pole: "Very fair" }), sdItem(KEY_B), sdItem(KEY_C)];
        assert.equal(classifyPhaseChange(phase(), phase({ items })).kind, "text");
    });
});

// The services' context items on a structural correction (#1420, wave 3
// contract 12): both sides are compared with only the corrected phase's item
// keys, so a removed item's key may go, and nothing else may change.
describe("classifyPhaseChange: the services' context items (#1420)", () => {
    const services = contextItemKeys => ({
        enabledServiceIds: ["argumentation-tutor-system"],
        contextItemKeys,
    });

    it("lets a removed item's key be dropped from the context items", () => {
        const before = phase({ externalServices: services([KEY_A, KEY_B]) });
        const after = phase({
            items:            [sdItem(KEY_A), sdItem(KEY_C)],
            externalServices: services([KEY_A]),
        });

        const result = classify(after, before);

        assert.equal(result.kind, "structural");
        assert.deepEqual(result.changedFields, ["items"]);
        assert.deepEqual(result.refusals, []);
        assert.deepEqual(result.items, { ...NO_ITEM_CHANGES, removed: [KEY_B] });
    });

    it("lets the only context item go with its item, leaving the list empty", () => {
        const before = phase({ externalServices: services([KEY_B]) });
        const after = phase({
            items:            [sdItem(KEY_A), sdItem(KEY_C)],
            externalServices: services([]),
        });
        assert.equal(classify(after, before).kind, "structural");
    });

    it("refuses an added item's key in the context items", () => {
        const before = phase({ externalServices: services([KEY_A]) });
        const after = phase({
            items:            [sdItem(KEY_A), sdItem(KEY_B), sdItem(KEY_C), sdItem(KEY_D)],
            externalServices: services([KEY_A, KEY_D]),
        });

        const result = classify(after, before);

        assert.equal(result.kind, "refused");
        assert.deepEqual(result.refusedFields, ["externalServices"]);
        assert.deepEqual(codesAndPaths(result.refusals), [{
            code: PHASE_CORRECTION_ERROR_CODES.SETTING_NOT_CORRECTABLE,
            path: "externalServices",
        }]);
    });

    it("refuses a kept item added to, or dropped from, the context items", () => {
        const before = phase({ externalServices: services([KEY_A]) });
        const added = classify(phase({ externalServices: services([KEY_A, KEY_C]) }), before);
        const dropped = classify(phase({ externalServices: services([]) }), before);
        const reordered = classify(phase({ externalServices: services([KEY_C, KEY_A]) }),
            phase({ externalServices: services([KEY_A, KEY_C]) }));

        for (const result of [added, dropped, reordered]) {
            assert.equal(result.kind, "refused");
            assert.deepEqual(result.refusedFields, ["externalServices"]);
        }
    });

    it("compares only the corrected phase's keys, so a removed item's key kept is left to "
        + "design validation", () => {
        const before = phase({ externalServices: services([KEY_A, KEY_B]) });
        const after = phase({
            items:            [sdItem(KEY_A), sdItem(KEY_C)],
            externalServices: services([KEY_A, KEY_B]),
        });
        // helpers/design-key-rules.js refuses KEY_B, which names no item.
        assert.equal(classify(after, before).kind, "structural");
    });

    it("still refuses any other change of the services", () => {
        const before = phase({ externalServices: services([KEY_A, KEY_B]) });
        const after = phase({
            items:            [sdItem(KEY_A), sdItem(KEY_C)],
            externalServices: { ...services([KEY_A]), enabledServiceIds: [] },
        });
        assert.deepEqual(classify(after, before).refusedFields, ["externalServices"]);
    });
});
