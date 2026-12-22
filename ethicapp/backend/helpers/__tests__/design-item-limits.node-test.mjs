// The completeness rule of items per phase by type (#1397, epic #1364,
// decision J): a phase may mix item types, each up to its limit, and a phase
// over a limit leaves the design incomplete, at the phase's items, with the
// type and the limit.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { newKey } from "../../../common/modules/item-keys.js";
import { designCompletenessErrors } from "../design-completeness-rules.js";
import {
    DESIGN_COMPLETENESS_ERROR_CODES,
    designCompleteness,
    validateDesign,
} from "../design-validation.js";

const TOO_MANY = DESIGN_COMPLETENESS_ERROR_CODES.TOO_MANY_ITEMS_OF_TYPE;

function sdItem() {
    return {
        key:              newKey(),
        type:             "semantic-differential",
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:                                "Should Ana report her colleague?",
            l_pole:                                "She must",
            r_pole:                                "She must not",
            points:                                7,
            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       0,
        },
    };
}

function rlItem() {
    const element = name => ({
        key:             newKey(),
        name,
        just_required:   false,
        justify_order:   false,
        min_just_length: 0,
    });
    return {
        key:              newKey(),
        type:             "rankable-list",
        definitionSchema: "rankable-list/v1",
        definition:       { q_text: "Order them", elements: [element("Ana"), element("Luis")] },
    };
}

function phase(items) {
    return {
        key:                newKey(),
        mode:               "individual",
        chat:               false,
        anonymous:          false,
        stdntAmount:        1,
        grouping_algorithm: null,
        instructions:       "Answer on your own.",
        prevPhasesResponse: [],
        items,
    };
}

function design(phases) {
    return { schemaVersion: "ethicapp-design/v2", title: "Reporting a colleague", phases };
}

function times(count, build) {
    return Array.from({ length: count }, build);
}

// The registry's rules on everything but limits: every type available, so
// only the limit rule speaks for a rankable list.
const ALL_AVAILABLE = {
    isAvailable:      () => true,
    maxItemsPerPhase: type => ({ "semantic-differential": 3, "rankable-list": 1 })[type] ?? null,
};

describe("too-many-items-of-type (#1397)", () => {
    it("is in the design-level completeness codes", () => {
        assert.equal(TOO_MANY, "too-many-items-of-type");
    });

    it("finds a phase with three semantic differentials complete", () => {
        const document = design([phase(times(3, sdItem))]);
        assert.deepEqual(designCompleteness(document), { complete: true, completenessErrors: [] });
    });

    it("reports a phase with four, with the code, path, type, limit and phase key", () => {
        const document = design([phase(times(4, sdItem))]);
        assert.deepEqual(designCompleteness(document), {
            complete:           false,
            completenessErrors: [{
                code:     TOO_MANY,
                path:     "/phases/0/items",
                type:     "semantic-differential",
                limit:    3,
                phaseKey: document.phases[0].key,
            }],
        });
    });

    it("reports a phase with two rankable lists, beside their unavailable type", () => {
        const document = design([phase([rlItem(), rlItem()])]);
        const { completenessErrors } = validateDesign(document);
        assert.deepEqual(completenessErrors.map(({ code, path, type, limit }) => ({ code, path, type, limit })), [
            { code: TOO_MANY, path: "/phases/0/items", type: "rankable-list", limit: 1 },
            { code: "item-type-unavailable", path: "/phases/0/items/0/type", type: "rankable-list", limit: undefined },
            { code: "item-type-unavailable", path: "/phases/0/items/1/type", type: "rankable-list", limit: undefined },
        ]);
        assert.deepEqual(designCompletenessErrors(document, ALL_AVAILABLE),
            [{ code: TOO_MANY, path: "/phases/0/items", type: "rankable-list", limit: 1 }],
            "the limit counts whether or not the type is available");
    });

    it("finds mixed types within their limits complete", () => {
        const document = design([phase([sdItem(), rlItem(), sdItem(), sdItem()])]);
        assert.deepEqual(designCompletenessErrors(document, ALL_AVAILABLE), []);
        assert.deepEqual(validateDesign(document).completenessErrors.map(error => error.code),
            ["item-type-unavailable"], "only the rankable list's availability");
    });

    it("reports each type over its limit once, in the order it first appears", () => {
        const document = design([phase([rlItem(), ...times(4, sdItem), rlItem()])]);
        assert.deepEqual(designCompletenessErrors(document, ALL_AVAILABLE), [
            { code: TOO_MANY, path: "/phases/0/items", type: "rankable-list", limit: 1 },
            { code: TOO_MANY, path: "/phases/0/items", type: "semantic-differential", limit: 3 },
        ]);
    });

    it("reports only the phase over the limit among several", () => {
        const document = design([
            phase(times(3, sdItem)),
            phase(times(5, sdItem)),
            phase([sdItem()]),
        ]);
        assert.deepEqual(validateDesign(document).completenessErrors, [{
            code:     TOO_MANY,
            path:     "/phases/1/items",
            type:     "semantic-differential",
            limit:    3,
            phaseKey: document.phases[1].key,
        }]);
    });

    it("reads the limits from the registry it is given, and leaves unknown types to it", () => {
        const document = design([phase(times(2, sdItem))]);
        const lower = { ...ALL_AVAILABLE, maxItemsPerPhase: () => 1 };
        assert.deepEqual(designCompletenessErrors(document, lower),
            [{ code: TOO_MANY, path: "/phases/0/items", type: "semantic-differential", limit: 1 }]);

        const unknown = design([phase([{ type: "open-question" }, { type: "open-question" }])]);
        assert.deepEqual(designCompletenessErrors(unknown, ALL_AVAILABLE), []);
    });
});
