// validateDesign (#1325, epic #1321): the shape and completeness of a saved
// design. The canonical examples of canonical-schemas/design/ are the cases
// every implementation of the key rules must agree on; the ethicapp image's
// test stage copies the whole folder.
/* global URL, structuredClone */
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import {
    DESIGN_COMPLETENESS_ERROR_CODES,
    KEY_RULE_CODES,
    designCompleteness,
    invalidDesignDocumentRefusal,
    validateDesign,
} from "../design-validation.js";
import { keyRuleErrors } from "../design-key-rules.js";

const EXAMPLES = new URL(
    "../../../../canonical-schemas/design/examples/ethicapp-design-v2/",
    import.meta.url,
);

function examples(folder) {
    const directory = new URL(`${folder}/`, EXAMPLES);
    return fs.readdirSync(directory)
        .filter(file => file.endsWith(".json"))
        .sort()
        .map(file => ({
            file,
            document: JSON.parse(fs.readFileSync(new URL(file, directory), "utf8")),
        }));
}

function example(folder, file) {
    return examples(folder).find(entry => entry.file === file).document;
}

// The rule each invalid-references example breaks, and where, as
// canonical-schemas/design/__tests__/ethicapp-design-v2.schema.node-test.mjs
// lists them for the reference implementation.
const REFERENCE_FAILURES = Object.freeze({
    "context-item-key-is-a-phase-key.json":    ["context-item-not-in-phase", "/phases/1/externalServices/contextItemKeys/0"],
    "context-item-key-unknown.json":           ["context-item-not-in-phase", "/phases/1/externalServices/contextItemKeys/0"],
    "context-item-of-another-phase.json":      ["context-item-not-in-phase", "/phases/1/externalServices/contextItemKeys/1"],
    "duplicate-item-key.json":                 ["unique-key", "/phases/1/items/1/key"],
    "item-key-is-a-phase-key.json":            ["unique-key", "/phases/0/items/1/key"],
    "previous-phase-is-a-later-phase.json":    ["previous-phase-not-earlier", "/phases/0/prevPhasesResponse/0"],
    "previous-phase-is-an-item-key.json":      ["previous-phase-not-earlier", "/phases/1/prevPhasesResponse/0"],
    "previous-phase-is-the-phase-itself.json": ["previous-phase-not-earlier", "/phases/1/prevPhasesResponse/0"],
});

const KEY_1 = "11111111-1111-4111-8111-111111111111";
const KEY_2 = "22222222-2222-4222-8222-222222222222";
const KEY_3 = "33333333-3333-4333-8333-333333333333";
const KEY_4 = "44444444-4444-4444-8444-444444444444";
const KEY_5 = "55555555-5555-4555-8555-555555555555";

function sdItem(key, definition = {}) {
    return {
        key,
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
            ...definition,
        },
    };
}

function rankableItem(key) {
    return {
        key,
        type:             "rankable-list",
        definitionSchema: "rankable-list/v1",
        definition:       {
            q_text:   "Rank them",
            elements: [
                { key: KEY_4, name: "First", just_required: false, justify_order: false, min_just_length: 0 },
                { key: KEY_5, name: "Second", just_required: false, justify_order: false, min_just_length: 0 },
            ],
        },
    };
}

function phase(key, fields = {}) {
    return {
        key,
        mode:               "individual",
        chat:               false,
        anonymous:          false,
        stdntAmount:        1,
        grouping_algorithm: null,
        instructions:       "Answer",
        prevPhasesResponse: [],
        items:              [],
        ...fields,
    };
}

function design(phases) {
    return { schemaVersion: "ethicapp-design/v2", title: "Reporting a colleague", phases };
}

function codesAndPaths(errors) {
    return errors.map(({ code, path }) => `${code} ${path}`);
}

describe("the canonical design v2 examples", () => {
    it("rejects every invalid-references example with its rule, at its place", () => {
        const invalid = examples("invalid-references");
        assert.deepEqual(invalid.map(entry => entry.file), Object.keys(REFERENCE_FAILURES).sort());
        for (const { file, document } of invalid) {
            const [code, path] = REFERENCE_FAILURES[file];
            const { shapeErrors, completenessErrors } = validateDesign(document);
            assert.deepEqual(codesAndPaths(shapeErrors), [`${code} ${path}`], file);
            assert.deepEqual(completenessErrors, [], file);
        }
    });

    it("accepts every valid example's shape", () => {
        const valid = examples("valid");
        assert.ok(valid.length > 0);
        for (const { file, document } of valid) {
            assert.deepEqual(validateDesign(document).shapeErrors, [], file);
        }
    });

    it("rejects every invalid-shape example", () => {
        for (const { file, document } of examples("invalid-shape")) {
            assert.notDeepEqual(validateDesign(document).shapeErrors, [], file);
        }
    });

    it("computes the completeness of the valid examples", () => {
        const completeness = Object.fromEntries(examples("valid")
            .map(({ file, document }) => [file, codesAndPaths(validateDesign(document).completenessErrors)]));
        // The rankable lists are not available yet (decision D).
        assert.deepEqual(completeness["mixed-item-types.json"], [
            "item-type-unavailable /phases/1/items/0/type",
        ]);
        assert.deepEqual(completeness["no-phases.json"], ["no-phases /phases"]);
        assert.deepEqual(completeness["optional-instructions.json"], [],
            "a phase without instructions (#1491) leaves the design complete");
        assert.ok(completeness["empty-draft.json"].length > 0);
        assert.ok(completeness["empty-draft.json"].every(entry => !entry.startsWith("no-phases")));
    });
});

describe("validateDesign: shape", () => {
    it("refuses a document that is not an object", () => {
        for (const document of [null, "design", 3, ["ethicapp-design/v2"]]) {
            assert.deepEqual(validateDesign(document), {
                shapeErrors:        [{ code: "invalid-document", path: "" }],
                completenessErrors: [],
            });
        }
    });

    it("refuses a v1 document, or any other version, with one error", () => {
        const v1 = { type: "semantic_differential", metainfo: { title: "T" }, phases: [] };
        for (const document of [v1, { ...v1, schemaVersion: "ethicapp-design/v1" }]) {
            assert.deepEqual(validateDesign(document).shapeErrors, [{
                code:     "unsupported-schema-version",
                path:     "/schemaVersion",
                expected: "ethicapp-design/v2",
            }]);
        }
    });

    it("reports schema errors with JSON Pointer paths and the keys they lie in", () => {
        const document = design([phase(KEY_1, { items: [sdItem(KEY_2, { points: "5" })] })]);
        document.phases[0].mode = "plenary";
        const { shapeErrors, completenessErrors } = validateDesign(document);
        assert.deepEqual(shapeErrors.map(({ message, ...error }) => {
            assert.equal(typeof message, "string");
            return error;
        }), [
            {
                code:     "schema-violation",
                path:     "/phases/0/mode",
                keyword:  "enum",
                phaseKey: KEY_1,
            },
        ]);
        assert.deepEqual(completenessErrors, []);
    });

    it("reports the registry's item shape errors once the schema passes", () => {
        const document = design([phase(KEY_1, { items: [sdItem(KEY_2, { points: "5" })] })]);
        assert.deepEqual(
            validateDesign(document).shapeErrors.map(({ code, path, phaseKey, itemKey }) => (
                { code, path, phaseKey, itemKey })),
            [{
                code:     "schema-violation",
                path:     "/phases/0/items/0/definition/points",
                phaseKey: KEY_1,
                itemKey:  KEY_2,
            }],
        );
    });

    it("refuses an unknown item type", () => {
        const item = { ...sdItem(KEY_2), type: "word-cloud", definitionSchema: "word-cloud/v1" };
        assert.deepEqual(validateDesign(design([phase(KEY_1, { items: [item] })])).shapeErrors, [{
            code:     "unknown-type",
            path:     "/phases/0/items/0/type",
            phaseKey: KEY_1,
            itemKey:  KEY_2,
        }]);
    });

    it("gives null keys where a phase or item has none", () => {
        const document = design([phase(KEY_1, { items: [sdItem(KEY_2)] })]);
        delete document.phases[0].key;
        delete document.phases[0].items[0].key;
        assert.deepEqual(
            validateDesign(document).shapeErrors.map(({ path, phaseKey, itemKey }) => ({ path, phaseKey, itemKey })),
            [
                { path: "/phases/0/key", phaseKey: null, itemKey: undefined },
                { path: "/phases/0/items/0/key", phaseKey: null, itemKey: null },
            ],
        );
    });

    it("runs the key rules only on a document the schema accepts", () => {
        const document = design([phase(KEY_1, { items: [sdItem(KEY_1)] })]);
        document.title = 3;
        assert.deepEqual(codesAndPaths(validateDesign(document).shapeErrors), [
            "schema-violation /title",
        ]);
    });

    it("reports each key rule with the offending key", () => {
        const document = design([
            phase(KEY_1, { items: [sdItem(KEY_2)], prevPhasesResponse: [KEY_3] }),
            phase(KEY_3, {
                items:            [sdItem(KEY_1)],
                externalServices: { contextItemKeys: [KEY_2] },
            }),
        ]);
        assert.deepEqual(validateDesign(document).shapeErrors, [
            {
                code:     KEY_RULE_CODES.PREVIOUS_PHASE_NOT_EARLIER,
                path:     "/phases/0/prevPhasesResponse/0",
                key:      KEY_3,
                phaseKey: KEY_1,
            },
            {
                code:     KEY_RULE_CODES.UNIQUE_KEY,
                path:     "/phases/1/items/0/key",
                key:      KEY_1,
                phaseKey: KEY_3,
                itemKey:  KEY_1,
            },
            {
                code:     KEY_RULE_CODES.CONTEXT_ITEM_NOT_IN_PHASE,
                path:     "/phases/1/externalServices/contextItemKeys/0",
                key:      KEY_2,
                phaseKey: KEY_3,
            },
        ]);
    });

    it("leaves rankable-list element keys to the registry", () => {
        const item = rankableItem(KEY_2);
        item.definition.elements[0].key = KEY_1;
        const document = design([phase(KEY_1, { items: [item] })]);
        assert.deepEqual(keyRuleErrors(document), []);
    });

    it("never mutates the document", () => {
        const document = design([phase(KEY_1, { items: [sdItem(KEY_2, { q_text: "" })] })]);
        const before = structuredClone(document);
        validateDesign(document);
        assert.deepEqual(document, before);
    });
});

describe("validateDesign: completeness", () => {
    it("finds nothing missing in a complete design", () => {
        const document = design([
            phase(KEY_1, { items: [sdItem(KEY_2)] }),
            phase(KEY_3, {
                mode:               "team",
                grouping_algorithm: "random",
                stdntAmount:        3,
                prevPhasesResponse: [KEY_1],
                items:              [sdItem(KEY_4)],
            }),
        ]);
        assert.deepEqual(validateDesign(document), { shapeErrors: [], completenessErrors: [] });
    });

    it("needs at least one phase", () => {
        assert.deepEqual(validateDesign(design([])).completenessErrors, [
            { code: DESIGN_COMPLETENESS_ERROR_CODES.NO_PHASES, path: "/phases" },
        ]);
    });

    it("needs a title, which launch sends as the session's name (#1355)", () => {
        for (const title of ["", "   ", "\n\t "]) {
            const document = { ...design([phase(KEY_1, { items: [sdItem(KEY_2)] })]), title };
            assert.deepEqual(validateDesign(document).completenessErrors, [
                { code: DESIGN_COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: "/title" },
            ], JSON.stringify(title));
        }
        const titled = { ...design([phase(KEY_1, { items: [sdItem(KEY_2)] })]), title: " A " };
        assert.deepEqual(validateDesign(titled).completenessErrors, []);
    });

    it("reports an empty title before the design's other errors, without phase or item keys", () => {
        assert.deepEqual(validateDesign({ ...design([]), title: "" }).completenessErrors, [
            { code: "empty-text", path: "/title" },
            { code: "no-phases", path: "/phases" },
        ]);
        assert.deepEqual(validateDesign({ ...design([phase(KEY_1)]), title: " " }).completenessErrors, [
            { code: "empty-text", path: "/title" },
            { code: "phase-without-items", path: "/phases/0/items", phaseKey: KEY_1 },
        ]);
    });

    it("needs at least one item in each phase", () => {
        assert.deepEqual(validateDesign(design([phase(KEY_1)])).completenessErrors, [
            { code: "phase-without-items", path: "/phases/0/items", phaseKey: KEY_1 },
        ]);
    });

    it("needs written phase instructions", () => {
        for (const instructions of ["", "  \n "]) {
            const document = design([phase(KEY_1, { instructions, items: [sdItem(KEY_2)] })]);
            assert.deepEqual(validateDesign(document).completenessErrors, [
                { code: "empty-text", path: "/phases/0/instructions", phaseKey: KEY_1 },
            ]);
        }
    });

    it("needs written instructions in a phase that says it has them (#1491)", () => {
        for (const instructions of ["", "  \n "]) {
            const document = design([phase(KEY_1, {
                instructions, hasInstructions: true, items: [sdItem(KEY_2)],
            })]);
            assert.deepEqual(validateDesign(document).completenessErrors, [
                { code: "empty-text", path: "/phases/0/instructions", phaseKey: KEY_1 },
            ]);
        }
    });

    it("asks for no instructions in a phase without them, whatever text it keeps (#1491)", () => {
        for (const instructions of ["", "  \n ", "Kept from before"]) {
            const document = design([phase(KEY_1, {
                instructions, hasInstructions: false, items: [sdItem(KEY_2)],
            })]);
            assert.deepEqual(validateDesign(document), { shapeErrors: [], completenessErrors: [] });
        }
    });

    it("refuses a hasInstructions that is not a boolean (#1491)", () => {
        const document = design([phase(KEY_1, { hasInstructions: "no", items: [sdItem(KEY_2)] })]);
        assert.deepEqual(codesAndPaths(validateDesign(document).shapeErrors), [
            "schema-violation /phases/0/hasInstructions",
        ]);
    });

    it("needs a grouping algorithm in a team phase", () => {
        const document = design([
            phase(KEY_1, { mode: "team", stdntAmount: 3, items: [sdItem(KEY_2)] }),
        ]);
        assert.deepEqual(validateDesign(document).completenessErrors, [
            { code: "grouping-algorithm-missing", path: "/phases/0/grouping_algorithm", phaseKey: KEY_1 },
        ]);
    });

    it("needs an earlier team phase with groups before a preserve phase", () => {
        const preserve = { mode: "team", stdntAmount: 3, grouping_algorithm: "preserve" };
        const error = {
            code: "preserve-without-earlier-team-phase",
            path: "/phases/1/grouping_algorithm",
        };

        const afterIndividual = design([
            phase(KEY_1, { items: [sdItem(KEY_2)] }),
            phase(KEY_3, { ...preserve, items: [sdItem(KEY_4)] }),
        ]);
        assert.deepEqual(validateDesign(afterIndividual).completenessErrors, [
            { ...error, phaseKey: KEY_3 },
        ]);

        const first = design([phase(KEY_1, { ...preserve, items: [sdItem(KEY_2)] })]);
        assert.deepEqual(codesAndPaths(validateDesign(first).completenessErrors), [
            "preserve-without-earlier-team-phase /phases/0/grouping_algorithm",
        ]);

        const afterTeam = design([
            phase(KEY_1, { mode: "team", stdntAmount: 3, grouping_algorithm: "random", items: [sdItem(KEY_2)] }),
            phase(KEY_3, { ...preserve, items: [sdItem(KEY_4)] }),
        ]);
        assert.deepEqual(validateDesign(afterTeam).completenessErrors, []);

        // A team phase without groups does not form any to preserve.
        const afterUngroupedTeam = design([
            phase(KEY_1, { mode: "team", stdntAmount: 3, items: [sdItem(KEY_2)] }),
            phase(KEY_3, { ...preserve, items: [sdItem(KEY_4)] }),
        ]);
        assert.deepEqual(codesAndPaths(validateDesign(afterUngroupedTeam).completenessErrors), [
            "grouping-algorithm-missing /phases/0/grouping_algorithm",
            "preserve-without-earlier-team-phase /phases/1/grouping_algorithm",
        ]);
    });

    it("does not check grouping in an individual phase, which forms no groups", () => {
        const document = design([
            phase(KEY_1, { grouping_algorithm: "preserve", items: [sdItem(KEY_2)] }),
        ]);
        assert.deepEqual(validateDesign(document).completenessErrors, []);
    });

    it("reports an item type that is not available to launch (decision D)", () => {
        const document = design([phase(KEY_1, { items: [rankableItem(KEY_2)] })]);
        assert.deepEqual(validateDesign(document).completenessErrors, [{
            code:     "item-type-unavailable",
            path:     "/phases/0/items/0/type",
            type:     "rankable-list",
            phaseKey: KEY_1,
            itemKey:  KEY_2,
        }]);
    });

    it("adds each item's own completeness errors, as JSON Pointers", () => {
        const document = design([phase(KEY_1, {
            instructions: "",
            items:        [sdItem(KEY_2, { q_text: " ", points: 1 })],
        })]);
        assert.deepEqual(validateDesign(document).completenessErrors, [
            { code: "empty-text", path: "/phases/0/instructions", phaseKey: KEY_1 },
            {
                code:     "empty-text",
                path:     "/phases/0/items/0/definition/q_text",
                phaseKey: KEY_1,
                itemKey:  KEY_2,
            },
            {
                code:     "too-few-points",
                path:     "/phases/0/items/0/definition/points",
                minimum:  2,
                phaseKey: KEY_1,
                itemKey:  KEY_2,
            },
        ]);
    });

    it("checks each item with the registry once", () => {
        const calls = [];
        const registry = {
            validateItemDefinition: item => {
                calls.push(item.key);
                return { shapeErrors: [], completenessErrors: [], available: true };
            },
            isAvailable:      () => true,
            maxItemsPerPhase: () => null,
        };
        const document = design([phase(KEY_1, { items: [sdItem(KEY_2), sdItem(KEY_3)] })]);
        assert.deepEqual(validateDesign(document, { registry }).completenessErrors, []);
        assert.deepEqual(calls, [KEY_2, KEY_3]);
    });
});

describe("designCompleteness", () => {
    it("is null for a document with shape errors", () => {
        assert.deepEqual(designCompleteness({ type: "ranking", phases: [] }), {
            complete:           null,
            completenessErrors: null,
        });
    });

    it("is false with the errors of an incomplete design, true for a complete one", () => {
        assert.deepEqual(designCompleteness(design([])), {
            complete:           false,
            completenessErrors: [{ code: "no-phases", path: "/phases" }],
        });
        assert.deepEqual(designCompleteness(example("valid", "preserved-groups.json")), {
            complete:           false,
            completenessErrors: validateDesign(example("valid", "preserved-groups.json")).completenessErrors,
        });
        assert.deepEqual(designCompleteness(design([phase(KEY_1, { items: [sdItem(KEY_2)] })])), {
            complete:           true,
            completenessErrors: [],
        });
    });
});

describe("invalidDesignDocumentRefusal", () => {
    it("answers 400 INVALID_DESIGN_DOCUMENT with the errors", () => {
        const errors = [{ code: "unsupported-schema-version", path: "/schemaVersion" }];
        assert.deepEqual(invalidDesignDocumentRefusal(errors), {
            status: 400,
            body:   {
                status:  "err",
                code:    "INVALID_DESIGN_DOCUMENT",
                message: "The design is not a valid ethicapp-design/v2 document.",
                errors,
            },
        });
    });
});
