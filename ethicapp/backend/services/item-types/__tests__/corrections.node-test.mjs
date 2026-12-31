import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    COMPLETENESS_ERROR_CODES,
    CORRECTION_ERROR_CODES,
    DEFAULT_ITEM_SCHEMA_ROOT,
    ItemTypeRuntimeError,
    RANKABLE_LIST,
    RUNTIME_ERROR_CODES,
    SEMANTIC_DIFFERENTIAL,
    SHAPE_ERROR_CODES,
    classifyDefinitionChange,
    createItemTypeRegistry,
    validateCorrectedDefinition,
} from "../index.js";
import { changedFields, sameValue, withoutUndefined } from "../correction-values.js";
import { SEMANTIC_DIFFERENTIAL_CORRECTIONS } from "../semantic-differential.js";
// The teacher app's copy of the rules (#1609). The image's backend-test stage
// copies it to the same path relative to this file (ethicapp/Dockerfile).
import { ITEM_CORRECTION_RULES }
    from "../../../../teacher-app/src/dashboard/corrections/itemCorrectionRules.js";

// Correction rules of the item type registry (epic #1414, #1416), against the
// canonical schemas.
const registry = createItemTypeRegistry({ schemaRoot: DEFAULT_ITEM_SCHEMA_ROOT });

const KEY = "0b8f3c52-4a1e-4c6b-9d2a-7e5f1a3b9c0d";
const OTHER_KEY = "5d2e8a71-3c4f-4b9e-8a1d-2f6c7b0e9d13";

function sdDefinition(overrides = {}) {
    return {
        q_text:                                "Is it fair?",
        q_text_content_type:                   "text/plain",
        l_pole:                                "Unfair",
        r_pole:                                "Fair",
        points:                                7,
        just_required:                         true,
        justification_minimum_length_required: true,
        min_just_length:                       5,
        ...overrides,
    };
}

function sdItem(definition = sdDefinition(), overrides = {}) {
    return {
        key:              KEY,
        type:             SEMANTIC_DIFFERENTIAL,
        definitionSchema: "semantic-differential/v1",
        definition,
        ...overrides,
    };
}

function classify(overrides, before = sdDefinition()) {
    return registry.classifyDefinitionChange(
        SEMANTIC_DIFFERENTIAL,
        before,
        { ...before, ...overrides },
    );
}

// A copy of an object without one property.
function omit(object, field) {
    const copy = { ...object };
    delete copy[field];
    return copy;
}

function codesAndPaths(errors) {
    return errors.map(({ code, path }) => ({ code, path }));
}

function runtimeError(code, path) {
    assert.equal(typeof code, "string");
    return error => error instanceof ItemTypeRuntimeError
        && error.code === code
        && error.errors[0].path === path;
}

// An available semantic differential that accepts no corrections, to test a
// type that declares `corrections: null` at runtime.
function registryWithoutCorrections() {
    const sd = registry.getItemType(SEMANTIC_DIFFERENTIAL);
    return createItemTypeRegistry({
        schemaRoot: DEFAULT_ITEM_SCHEMA_ROOT,
        entries:    [{ ...sd, corrections: null }],
    });
}

describe("correction values (#1416)", () => {
    it("compares structurally: key order, undefined and missing keys, array order", () => {
        assert.equal(sameValue({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }), true);
        assert.equal(sameValue({ a: 1, b: undefined }, { a: 1 }), true);
        assert.equal(sameValue({ a: 1 }, { a: 1, b: undefined }), true);
        assert.equal(sameValue([1, 2], [2, 1]), false);
        assert.equal(sameValue({ a: null }, {}), false);
        assert.equal(sameValue({ a: 1 }, { a: "1" }), false);
        assert.equal(sameValue([], {}), false);
    });

    it("lists the changed fields sorted, with defaults standing for a missing field", () => {
        assert.deepEqual(changedFields({ b: 1, a: 1 }, { a: 2, b: 2 }), ["a", "b"]);
        assert.deepEqual(changedFields({ a: 1 }, { a: 1, c: 3 }), ["c"]);
        assert.deepEqual(changedFields({ a: 1, c: 3 }, { a: 1 }), ["c"]);
        assert.deepEqual(changedFields({}, { t: "plain" }, { t: "plain" }), []);
        assert.deepEqual(changedFields({ t: "plain" }, {}, { t: "plain" }), []);
        assert.deepEqual(changedFields({}, { t: "markdown" }, { t: "plain" }), ["t"]);
    });

    it("drops properties holding undefined at any depth, as JSON would", () => {
        assert.deepEqual(
            withoutUndefined({ a: undefined, b: { c: undefined, d: 1 }, e: [{ f: undefined }] }),
            { b: { d: 1 }, e: [{}] },
        );
    });
});

describe("correction rules per item type (#1416)", () => {
    it("declares the semantic differential's text fields and its content type default", () => {
        const { corrections } = registry.getItemType(SEMANTIC_DIFFERENTIAL);
        assert.deepEqual([...corrections.textFields], ["q_text", "l_pole", "r_pole"]);
        assert.deepEqual({ ...corrections.defaults }, { q_text_content_type: "text/plain" });
        assert.ok(Object.isFrozen(corrections));
        assert.ok(Object.isFrozen(corrections.textFields));
    });

    it("declares that the rankable list accepts no corrections", () => {
        assert.equal(registry.getItemType(RANKABLE_LIST).corrections, null);
    });

    it("refuses an entry that does not declare its corrections, so a new type must decide", () => {
        const sd = registry.getItemType(SEMANTIC_DIFFERENTIAL);
        const withoutCorrections = omit(sd, "corrections");
        for (const entry of [withoutCorrections, { ...sd, corrections: undefined }]) {
            assert.throws(
                () => createItemTypeRegistry({ schemaRoot: DEFAULT_ITEM_SCHEMA_ROOT, entries: [entry] }),
                /Item type "semantic-differential" does not declare corrections/,
            );
        }
        const rl = registry.getItemType(RANKABLE_LIST);
        const rankableWithout = omit(rl, "corrections");
        assert.throws(
            () => createItemTypeRegistry({
                schemaRoot: DEFAULT_ITEM_SCHEMA_ROOT,
                entries:    [rankableWithout],
            }),
            /Item type "rankable-list" does not declare corrections/,
        );
    });

    it("refuses corrections that are malformed or name fields the schema does not have", () => {
        const sd = registry.getItemType(SEMANTIC_DIFFERENTIAL);
        const build = corrections => () => createItemTypeRegistry({
            schemaRoot: DEFAULT_ITEM_SCHEMA_ROOT,
            entries:    [{ ...sd, corrections }],
        });
        assert.throws(build(true), /does not declare corrections/);
        assert.throws(build({ textFields: "q_text" }), /textFields must be an array/);
        assert.throws(build({ textFields: [], defaults: [] }), /defaults an object/);
        assert.throws(build({ textFields: ["question"] }), /does not have: question/);
        assert.throws(build({ textFields: [], defaults: { content: "x" } }), /does not have: content/);
        assert.doesNotThrow(build({ textFields: [] }));
    });
});

describe("classifyDefinitionChange (#1416)", () => {
    it("classifies the same definition as none, whatever the key order", () => {
        assert.deepEqual(classify({}), { kind: "none", changedFields: [] });
        const reversed = Object.fromEntries(Object.entries(sdDefinition()).reverse());
        assert.deepEqual(
            registry.classifyDefinitionChange(SEMANTIC_DIFFERENTIAL, sdDefinition(), reversed),
            { kind: "none", changedFields: [] },
        );
    });

    it("treats undefined, a missing content type and text/plain as the same", () => {
        const withoutType = omit(sdDefinition(), "q_text_content_type");
        assert.deepEqual(
            registry.classifyDefinitionChange(SEMANTIC_DIFFERENTIAL, withoutType, sdDefinition()),
            { kind: "none", changedFields: [] },
        );
        assert.deepEqual(
            registry.classifyDefinitionChange(SEMANTIC_DIFFERENTIAL, sdDefinition(), withoutType),
            { kind: "none", changedFields: [] },
        );
        assert.deepEqual(classify({ q_text_content_type: undefined }).kind, "none");
    });

    for (const field of ["q_text", "l_pole", "r_pole"]) {
        it(`classifies a change of ${field} as text`, () => {
            assert.deepEqual(classify({ [field]: "Corrected" }), {
                kind:          "text",
                changedFields: [field],
            });
        });
    }

    it("classifies a change of every text field at once as text, fields sorted", () => {
        assert.deepEqual(classify({ q_text: "Q", l_pole: "L", r_pole: "R" }), {
            kind:          "text",
            changedFields: ["l_pole", "q_text", "r_pole"],
        });
    });

    for (const [field, value] of [
        ["points", 5],
        ["just_required", false],
        ["justification_minimum_length_required", false],
        ["min_just_length", 10],
        ["q_text_content_type", "text/markdown"],
    ]) {
        it(`classifies a change of ${field} as structural`, () => {
            assert.deepEqual(classify({ [field]: value }), {
                kind:          "structural",
                changedFields: [field],
            });
        });
    }

    it("classifies a content type written out as markdown where it was missing as structural", () => {
        const withoutType = omit(sdDefinition(), "q_text_content_type");
        assert.deepEqual(
            registry.classifyDefinitionChange(
                SEMANTIC_DIFFERENTIAL,
                withoutType,
                sdDefinition({ q_text_content_type: "text/markdown" }),
            ),
            { kind: "structural", changedFields: ["q_text_content_type"] },
        );
    });

    it("classifies text and structural changes together as structural, with every field", () => {
        assert.deepEqual(classify({ q_text: "Corrected", points: 5 }), {
            kind:          "structural",
            changedFields: ["points", "q_text"],
        });
    });

    it("classifies a field present on one side only like any other field", () => {
        assert.deepEqual(classify({ extra: true }), {
            kind:          "structural",
            changedFields: ["extra"],
        });
        const withoutPole = omit(sdDefinition(), "l_pole");
        assert.deepEqual(
            registry.classifyDefinitionChange(SEMANTIC_DIFFERENTIAL, sdDefinition(), withoutPole),
            { kind: "text", changedFields: ["l_pole"] },
        );
    });

    it("refuses an unknown or unavailable type and a definition that is not an object", () => {
        const def = sdDefinition();
        assert.throws(
            () => registry.classifyDefinitionChange("ranking", def, def),
            runtimeError(RUNTIME_ERROR_CODES.UNKNOWN_TYPE, "itemType"),
        );
        assert.throws(
            () => registry.classifyDefinitionChange(undefined, def, def),
            runtimeError(RUNTIME_ERROR_CODES.UNKNOWN_TYPE, "itemType"),
        );
        assert.throws(
            () => registry.classifyDefinitionChange(RANKABLE_LIST, { elements: [] }, { elements: [] }),
            runtimeError(RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE, "itemType"),
        );
        assert.throws(
            () => registry.classifyDefinitionChange(SEMANTIC_DIFFERENTIAL, def, null),
            runtimeError(RUNTIME_ERROR_CODES.INVALID_DEFINITION, "after"),
        );
        assert.throws(
            () => registry.classifyDefinitionChange(SEMANTIC_DIFFERENTIAL, [], def),
            runtimeError(RUNTIME_ERROR_CODES.INVALID_DEFINITION, "before"),
        );
    });

    it("refuses a change of a type that accepts no corrections, and accepts no change", () => {
        const strict = registryWithoutCorrections();
        assert.deepEqual(
            strict.classifyDefinitionChange(SEMANTIC_DIFFERENTIAL, sdDefinition(), sdDefinition()),
            { kind: "none", changedFields: [] },
        );
        assert.throws(
            () => strict.classifyDefinitionChange(
                SEMANTIC_DIFFERENTIAL,
                sdDefinition(),
                sdDefinition({ q_text: "Corrected" }),
            ),
            runtimeError(RUNTIME_ERROR_CODES.CORRECTIONS_NOT_ACCEPTED, "itemType"),
        );
    });

    it("runs on the default registry from the package's index", () => {
        assert.deepEqual(
            classifyDefinitionChange(
                SEMANTIC_DIFFERENTIAL,
                sdDefinition(),
                sdDefinition({ r_pole: "Very fair" }),
            ),
            { kind: "text", changedFields: ["r_pole"] },
        );
    });
});

describe("validateCorrectedDefinition (#1416)", () => {
    const validate = (after, before = sdItem()) =>
        registry.validateCorrectedDefinition(SEMANTIC_DIFFERENTIAL, before, after);

    it("accepts a text correction and returns its classification", () => {
        assert.deepEqual(validate(sdItem(sdDefinition({ q_text: "Is it just?" }))), {
            ok:     true,
            errors: [],
            change: { kind: "text", changedFields: ["q_text"] },
        });
    });

    it("accepts a structural correction and an unchanged item", () => {
        assert.deepEqual(validate(sdItem(sdDefinition({ points: 5 }))).change, {
            kind:          "structural",
            changedFields: ["points"],
        });
        assert.deepEqual(validate(sdItem()), {
            ok:     true,
            errors: [],
            change: { kind: "none", changedFields: [] },
        });
    });

    it("keeps the key, type and definition schema a correction leaves out", () => {
        const result = validate({ definition: sdDefinition({ l_pole: "Very unfair" }) });
        assert.equal(result.ok, true);
        assert.deepEqual(result.change, { kind: "text", changedFields: ["l_pole"] });
    });

    it("refuses a change of item type, definition schema or key, with what was expected", () => {
        assert.deepEqual(validate(sdItem(sdDefinition(), { type: RANKABLE_LIST })), {
            ok:     false,
            errors: [{
                code:     CORRECTION_ERROR_CODES.ITEM_TYPE_CHANGED,
                path:     "type",
                expected: SEMANTIC_DIFFERENTIAL,
            }],
            change: null,
        });
        assert.deepEqual(
            validate(sdItem(sdDefinition(), {
                definitionSchema: "semantic-differential/v2",
                key:              OTHER_KEY,
            })).errors,
            [
                {
                    code:     CORRECTION_ERROR_CODES.DEFINITION_SCHEMA_CHANGED,
                    path:     "definitionSchema",
                    expected: "semantic-differential/v1",
                },
                { code: CORRECTION_ERROR_CODES.ITEM_KEY_CHANGED, path: "key", expected: KEY },
            ],
        );
    });

    it("refuses an item whose stored type is not the type corrected", () => {
        const before = sdItem(sdDefinition(), { type: RANKABLE_LIST });
        assert.deepEqual(codesAndPaths(validate({ definition: sdDefinition() }, before).errors), [
            { code: CORRECTION_ERROR_CODES.ITEM_TYPE_CHANGED, path: "type" },
        ]);
    });

    it("does not check the key when the item corrected has none", () => {
        const before = omit(sdItem(), "key");
        assert.equal(validate(sdItem(sdDefinition(), { key: OTHER_KEY }), before).ok, true);
    });

    it("refuses an incomplete corrected definition with the completeness codes", () => {
        for (const [overrides, expected] of [
            [{ q_text: "" }, [{ code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: "definition.q_text" }]],
            [{ l_pole: "   " }, [{ code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: "definition.l_pole" }]],
            [{ points: 1 }, [{ code: COMPLETENESS_ERROR_CODES.TOO_FEW_POINTS, path: "definition.points" }]],
            [{ min_just_length: 3 }, [{
                code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_TOO_SHORT,
                path: "definition.min_just_length",
            }]],
            [{ just_required: false }, [
                {
                    code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
                    path: "definition.justification_minimum_length_required",
                },
                {
                    code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
                    path: "definition.min_just_length",
                },
            ]],
        ]) {
            const result = validate(sdItem(sdDefinition(overrides)));
            assert.equal(result.ok, false, JSON.stringify(overrides));
            assert.equal(result.change, null);
            assert.deepEqual(codesAndPaths(result.errors), expected, JSON.stringify(overrides));
        }
    });

    it("refuses a corrected definition that breaks the schema with schema violations", () => {
        for (const [overrides, path] of [
            [{ points: -1 }, "definition.points"],
            [{ points: "7" }, "definition.points"],
            [{ q_text_content_type: "text/html" }, "definition.q_text_content_type"],
            [{ extra: true }, "definition.extra"],
            [{ q_text: undefined }, "definition.q_text"],
        ]) {
            const result = validate(sdItem(sdDefinition(overrides)));
            assert.equal(result.ok, false, JSON.stringify(overrides));
            assert.deepEqual(
                codesAndPaths(result.errors),
                [{ code: SHAPE_ERROR_CODES.SCHEMA_VIOLATION, path }],
                JSON.stringify(overrides),
            );
        }
        assert.deepEqual(codesAndPaths(validate({ definition: "Is it fair?" }).errors), [
            { code: SHAPE_ERROR_CODES.SCHEMA_VIOLATION, path: "definition" },
        ]);
        for (const after of [{}, { definition: undefined }]) {
            assert.deepEqual(codesAndPaths(validate(after).errors), [
                { code: SHAPE_ERROR_CODES.SCHEMA_VIOLATION, path: "definition" },
            ]);
        }
    });

    it("treats an optional property holding undefined as missing", () => {
        assert.deepEqual(validate(sdItem(sdDefinition({ q_text_content_type: undefined }))), {
            ok:     true,
            errors: [],
            change: { kind: "none", changedFields: [] },
        });
    });

    it("refuses an unknown or unavailable type", () => {
        for (const type of ["ranking", undefined, 7]) {
            assert.deepEqual(
                registry.validateCorrectedDefinition(type, sdItem(), sdItem()).errors,
                [{ code: CORRECTION_ERROR_CODES.UNKNOWN_TYPE, path: "type" }],
            );
        }
        const rankable = {
            key:              KEY,
            type:             RANKABLE_LIST,
            definitionSchema: "rankable-list/v1",
            definition:       { elements: [] },
        };
        assert.deepEqual(
            registry.validateCorrectedDefinition(RANKABLE_LIST, rankable, rankable),
            {
                ok:     false,
                errors: [{ code: CORRECTION_ERROR_CODES.UNAVAILABLE_TYPE, path: "type" }],
                change: null,
            },
        );
    });

    it("refuses items that are not objects or a stored item without a definition", () => {
        assert.deepEqual(codesAndPaths(validate(null, null).errors), [
            { code: CORRECTION_ERROR_CODES.INVALID_ITEM, path: "before" },
            { code: CORRECTION_ERROR_CODES.INVALID_ITEM, path: "" },
        ]);
        const withoutDefinition = omit(sdItem(), "definition");
        assert.deepEqual(codesAndPaths(validate(sdItem(), withoutDefinition).errors), [
            { code: CORRECTION_ERROR_CODES.INVALID_ITEM, path: "before" },
        ]);
        assert.deepEqual(codesAndPaths(validate([]).errors), [
            { code: CORRECTION_ERROR_CODES.INVALID_ITEM, path: "" },
        ]);
    });

    it("refuses a changed definition of a type that accepts no corrections", () => {
        const strict = registryWithoutCorrections();
        assert.deepEqual(
            strict.validateCorrectedDefinition(
                SEMANTIC_DIFFERENTIAL,
                sdItem(),
                sdItem(sdDefinition({ q_text: "Corrected" })),
            ),
            {
                ok:     false,
                errors: [{ code: CORRECTION_ERROR_CODES.CORRECTIONS_NOT_ACCEPTED, path: "definition" }],
                change: null,
            },
        );
        assert.equal(
            strict.validateCorrectedDefinition(SEMANTIC_DIFFERENTIAL, sdItem(), sdItem()).ok,
            true,
        );
    });

    it("runs on the default registry from the package's index", () => {
        assert.deepEqual(
            validateCorrectedDefinition(
                SEMANTIC_DIFFERENTIAL,
                sdItem(),
                sdItem(sdDefinition({ q_text: "" })),
            ).errors.map(({ code }) => code),
            [COMPLETENESS_ERROR_CODES.EMPTY_TEXT],
        );
    });
});

describe("the teacher app's correction rules", () => {
    it("cover the types the dashboard corrects with the registry's rules", () => {
        assert.deepEqual(Object.keys(ITEM_CORRECTION_RULES), [SEMANTIC_DIFFERENTIAL]);
        const rules = ITEM_CORRECTION_RULES[SEMANTIC_DIFFERENTIAL];
        assert.deepEqual([...rules.textFields], [...SEMANTIC_DIFFERENTIAL_CORRECTIONS.textFields]);
        assert.deepEqual({ ...rules.defaults }, { ...SEMANTIC_DIFFERENTIAL_CORRECTIONS.defaults });
    });
});
