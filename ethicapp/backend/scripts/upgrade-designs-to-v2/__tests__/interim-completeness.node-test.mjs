// The completeness the cutover script reports on main (#1327) until
// validateDesign (#1325) replaces it: the design-level minimum and each item's
// registry rules, with JSON Pointer paths into the v2 document.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    INTERIM_COMPLETENESS_CODES as CODES,
    computeInterimCompleteness,
} from "../interim-completeness.js";

const KEY = "00000000-0000-4000-8000-000000000001";

function semanticDifferential(overrides = {}) {
    return {
        key:              KEY,
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:                                "Question",
            l_pole:                                "Left",
            r_pole:                                "Right",
            points:                                5,
            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       0,
            ...overrides,
        },
    };
}

function phase(items) {
    return {
        key:                "00000000-0000-4000-8000-000000000009",
        mode:               "individual",
        chat:               false,
        anonymous:          true,
        stdntAmount:        1,
        grouping_algorithm: null,
        instructions:       "",
        prevPhasesResponse: [],
        items,
    };
}

function design(phases) {
    return { schemaVersion: "ethicapp-design/v2", title: "", phases };
}

describe("computeInterimCompleteness", () => {
    it("finds nothing in a complete design", () => {
        assert.deepEqual(computeInterimCompleteness(design([phase([semanticDifferential()])])), []);
    });

    it("reports a design without phases and a phase without items", () => {
        assert.deepEqual(computeInterimCompleteness(design([])), [
            { code: CODES.NO_PHASES, path: "/phases" },
        ]);
        assert.deepEqual(
            computeInterimCompleteness(design([phase([semanticDifferential()]), phase([])])),
            [{ code: CODES.PHASE_WITHOUT_ITEMS, path: "/phases/1/items" }],
        );
    });

    it("reports each item's completeness errors at the item's path", () => {
        const errors = computeInterimCompleteness(design([
            phase([semanticDifferential(), semanticDifferential({ l_pole: " ", points: 1 })]),
        ]));
        assert.deepEqual(errors.map(({ code, path }) => ({ code, path })), [
            { code: "empty-text", path: "/phases/0/items/1/definition/l_pole" },
            { code: "too-few-points", path: "/phases/0/items/1/definition/points" },
        ]);
    });

    it("reports an item type that is not available", () => {
        const registry = {
            validateItemDefinition: () => ({
                shapeErrors:        [],
                completenessErrors: [{ code: "too-few-elements", path: "definition.elements" }],
                available:          false,
            }),
        };
        assert.deepEqual(
            computeInterimCompleteness(design([phase([semanticDifferential()])]), { registry }),
            [
                { code: CODES.ITEM_TYPE_UNAVAILABLE, path: "/phases/0/items/0/type" },
                { code: "too-few-elements", path: "/phases/0/items/0/definition/elements" },
            ],
        );
    });
});
