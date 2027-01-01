import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";

import {
    DEFAULT_ITEM_SCHEMA_ROOT,
    ItemTypeRuntimeError,
    ItemTypeSchemaError,
    RANKABLE_LIST,
    RESPONSE_ERROR_CODES,
    RUNTIME_ERROR_CODES,
    SCHEMA_LOAD_ERROR_CODES,
    SEMANTIC_DIFFERENTIAL,
    SEMANTIC_DIFFERENTIAL_RESPONSE_SCHEMA,
    SHAPE_ERROR_CODES,
    createItemTypeRegistry,
    getItemTypeRegistry,
    itemText,
    materializeItem,
    reportColumns,
    reportRow,
    responseStatistics,
    validateResponse,
} from "../index.js";
import { responseSchemaFile } from "../item-type-schemas.js";
import { rankableListItemText } from "../rankable-list.js";
import { RESPONSES_REPORT_COMMON_COLUMNS } from
    "../../../controllers/activities/report-query-builders.js";

// The runtime of the item type registry (#1366, epic #1364), against the
// canonical schemas: canonical-schemas/items/ in the repository, and
// /canonical-schemas/items in the image's test stage.
const registry = createItemTypeRegistry({ schemaRoot: DEFAULT_ITEM_SCHEMA_ROOT });

const KEY = "0b8f3c52-4a1e-4c6b-9d2a-7e5f1a3b9c0d";
const ELEMENT_KEY_A = "5d2e8a71-3c4f-4b9e-8a1d-2f6c7b0e9d13";
const ELEMENT_KEY_B = "9a7c1e3f-6b2d-4e8a-b5c9-0d1f2e3a4b5c";

function sdDefinition(overrides = {}) {
    return {
        q_text:                                "Is it **fair**?",
        q_text_content_type:                   "text/markdown",
        l_pole:                                "Unfair",
        r_pole:                                "Fair",
        points:                                7,
        just_required:                         true,
        justification_minimum_length_required: true,
        min_just_length:                       5,
        ...overrides,
    };
}

function sdItem(definition = sdDefinition()) {
    return {
        key:              KEY,
        type:             SEMANTIC_DIFFERENTIAL,
        definitionSchema: "semantic-differential/v1",
        definition,
    };
}

function rlItem() {
    const element = key => ({
        key, name: "An element", just_required: false, justify_order: false, min_just_length: 0,
    });
    return {
        key:              KEY,
        type:             RANKABLE_LIST,
        definitionSchema: "rankable-list/v1",
        definition:       { elements: [element(ELEMENT_KEY_A), element(ELEMENT_KEY_B)] },
    };
}

function validate(body, definition = sdDefinition(), extra = {}) {
    return registry.validateResponse({
        itemType: SEMANTIC_DIFFERENTIAL,
        definition,
        body,
        ...extra,
    });
}

function codes(result) {
    return result.errors.map(({ code, path }) => `${code} ${path}`);
}

const FIVE_WORDS = "one two three four five";

describe("validateResponse: semantic differential (#1366)", () => {
    it("accepts a value on the scale with a long enough justification", () => {
        assert.deepEqual(validate({ value: 4, justification: FIVE_WORDS }), {
            ok:             true,
            errors:         [],
            responseSchema: SEMANTIC_DIFFERENTIAL_RESPONSE_SCHEMA,
            response:       { value: 4, justification: FIVE_WORDS },
        });
    });

    it("accepts both ends of the scale", () => {
        assert.equal(validate({ value: 1, justification: FIVE_WORDS }).ok, true);
        assert.equal(validate({ value: 7, justification: FIVE_WORDS }).ok, true);
    });

    it("refuses a value of 0 through the schema", () => {
        const result = validate({ value: 0, justification: FIVE_WORDS });
        assert.equal(result.ok, false);
        assert.equal(result.response, null);
        assert.deepEqual(codes(result), ["schema-violation body.value"]);
        assert.equal(result.errors[0].keyword, "minimum");
    });

    it("refuses a value above the scale's points, with the scale", () => {
        const result = validate({ value: 8, justification: FIVE_WORDS });
        assert.deepEqual(result.errors, [{
            code:    RESPONSE_ERROR_CODES.VALUE_OUT_OF_SCALE,
            path:    "body.value",
            minimum: 1,
            maximum: 7,
        }]);
    });

    it("refuses a value that is not an integer, a numeric string included", () => {
        for (const value of [2.5, "3", null, true]) {
            const result = validate({ value, justification: FIVE_WORDS });
            assert.deepEqual(codes(result), ["schema-violation body.value"], String(value));
            assert.equal(result.errors[0].keyword, "type");
        }
    });

    it("refuses a body without a value, or one that is not an object", () => {
        assert.deepEqual(codes(validate({ justification: FIVE_WORDS })),
            ["schema-violation body.value"]);
        for (const body of [undefined, null, 4, "4", [4]]) {
            assert.deepEqual(codes(validate(body)), ["schema-violation body"], String(body));
        }
    });

    it("refuses extra properties, v1 names included", () => {
        const result = validate({ value: 4, justification: FIVE_WORDS, sel: 4, comment: "x" });
        assert.deepEqual(codes(result), [
            "schema-violation body.sel",
            "schema-violation body.comment",
        ]);
        assert.ok(result.errors.every(({ keyword }) => keyword === "additionalProperties"));
    });

    it("refuses a justification that is not a string", () => {
        assert.deepEqual(codes(validate({ value: 4, justification: 12345 })),
            ["schema-violation body.justification"]);
    });

    it("refuses a missing justification when one is required", () => {
        assert.deepEqual(validate({ value: 4 }).errors, [{
            code: RESPONSE_ERROR_CODES.JUSTIFICATION_REQUIRED,
            path: "body.justification",
        }]);
        assert.deepEqual(codes(validate({ value: 4, justification: "" })),
            ["justification-required body.justification"]);
    });

    it("treats a justification of whitespace only as none", () => {
        assert.deepEqual(codes(validate({ value: 4, justification: " \t\n " })),
            ["justification-required body.justification"]);
        const optional = sdDefinition({
            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       0,
        });
        assert.deepEqual(validate({ value: 4, justification: "   " }, optional).response,
            { value: 4 });
    });

    it("accepts exactly the minimum number of words, and refuses one fewer", () => {
        assert.equal(validate({ value: 4, justification: FIVE_WORDS }).ok, true);
        assert.deepEqual(validate({ value: 4, justification: "one two three four" }).errors, [{
            code:    RESPONSE_ERROR_CODES.JUSTIFICATION_TOO_SHORT,
            path:    "body.justification",
            minimum: 5,
        }]);
    });

    it("counts words as the v1 route did: trimmed, split on any whitespace", () => {
        const spaced = "  one\ttwo\n\nthree   four five  ";
        const result = validate({ value: 4, justification: spaced });
        assert.equal(result.ok, true);
        assert.deepEqual(result.response, {
            value:         4,
            justification: "one\ttwo\n\nthree   four five",
        });
        assert.deepEqual(codes(validate({ value: 4, justification: "one-two-three-four-five" })),
            ["justification-too-short body.justification"]);
    });

    it("applies no minimum when the minimum length is not required", () => {
        const definition = sdDefinition({
            justification_minimum_length_required: false,
            min_just_length:                       8,
        });
        assert.equal(validate({ value: 4, justification: "short" }, definition).ok, true);
    });

    it("accepts no justification when none is required, and applies the minimum to one given", () => {
        const optional = sdDefinition({ just_required: false });
        assert.deepEqual(validate({ value: 3 }, optional).response, { value: 3 });
        assert.deepEqual(codes(validate({ value: 3, justification: "too short" }, optional)),
            ["justification-too-short body.justification"]);
    });

    it("reports every rule a valid-shaped body breaks", () => {
        assert.deepEqual(codes(validate({ value: 9 })), [
            "value-out-of-scale body.value",
            "justification-required body.justification",
        ]);
    });

    it("runs the rules only on a body that matches the schema", () => {
        assert.deepEqual(codes(validate({ value: 9, extra: true })),
            ["schema-violation body.extra"]);
    });

    it("accepts the type's response schema, and refuses another type's", () => {
        const own = validate({ value: 4, justification: FIVE_WORDS },
            sdDefinition(), { responseSchema: SEMANTIC_DIFFERENTIAL_RESPONSE_SCHEMA });
        assert.equal(own.ok, true);
        for (const responseSchema of ["rankable-list-response/v1",
            "semantic-differential-response/v2", "semantic-differential/v1", null]) {
            const result = validate({ value: 4, justification: FIVE_WORDS },
                sdDefinition(), { responseSchema });
            assert.deepEqual(result.errors, [{
                code:     RESPONSE_ERROR_CODES.RESPONSE_SCHEMA_MISMATCH,
                path:     "responseSchema",
                expected: SEMANTIC_DIFFERENTIAL_RESPONSE_SCHEMA,
            }], String(responseSchema));
            assert.equal(result.response, null);
        }
    });

    it("refuses an item instance whose definition is not valid", () => {
        const result = validate({ value: 4 }, sdDefinition({ points: "7", ans_format: {} }));
        assert.deepEqual(codes(result), [
            "invalid-definition definition.points",
            "invalid-definition definition.ans_format",
        ]);
        const withoutDefinition = registry.validateResponse({
            itemType: SEMANTIC_DIFFERENTIAL, body: { value: 4 },
        });
        assert.deepEqual(codes(withoutDefinition), ["invalid-definition definition"]);
    });
});

describe("validateResponse: types (#1366)", () => {
    it("refuses an unknown type", () => {
        for (const itemType of ["essay", undefined, 3, "__proto__"]) {
            const result = registry.validateResponse({
                itemType, definition: sdDefinition(), body: { value: 4 },
            });
            assert.deepEqual(result, {
                ok:             false,
                errors:         [{ code: RESPONSE_ERROR_CODES.UNKNOWN_TYPE, path: "itemType" }],
                responseSchema: null,
                response:       null,
            }, String(itemType));
        }
        assert.equal(registry.validateResponse().errors[0].code, "unknown-type");
    });

    it("refuses the rankable list, which is not available", () => {
        const result = registry.validateResponse({
            itemType:   RANKABLE_LIST,
            definition: rlItem().definition,
            body:       { order: [ELEMENT_KEY_A, ELEMENT_KEY_B] },
        });
        assert.deepEqual(result.errors,
            [{ code: RESPONSE_ERROR_CODES.UNAVAILABLE_TYPE, path: "itemType" }]);
    });
});

describe("materializeItem (#1366)", () => {
    it("returns the key, type, schema and a copy of the definition of a valid item", () => {
        const item = sdItem();
        const instance = registry.materializeItem(item);
        assert.deepEqual(instance, {
            itemKey:          KEY,
            itemType:         SEMANTIC_DIFFERENTIAL,
            definitionSchema: "semantic-differential/v1",
            definition:       sdDefinition(),
        });
        instance.definition.points = 3;
        assert.equal(item.definition.points, 7);
    });

    it("does not check completeness again", () => {
        const draft = sdDefinition({ q_text: "", points: 1 });
        assert.equal(registry.materializeItem(sdItem(draft)).definition.points, 1);
    });

    function refusal(item) {
        try {
            registry.materializeItem(item);
        } catch (error) {
            assert.ok(error instanceof ItemTypeRuntimeError);
            assert.equal(error.code, error.errors[0].code);
            return error.errors.map(({ code, path }) => `${code} ${path}`);
        }
        assert.fail("materializeItem did not throw");
    }

    it("refuses an item whose definition does not match its schema", () => {
        assert.deepEqual(refusal(sdItem(sdDefinition({ points: 2.5, extra: 1 }))), [
            "schema-violation definition.points",
            "schema-violation definition.extra",
        ]);
        const withoutDefinition = sdItem();
        delete withoutDefinition.definition;
        assert.deepEqual(refusal(withoutDefinition), ["schema-violation definition"]);
    });

    it("refuses another type's definition schema", () => {
        assert.deepEqual(refusal({ ...sdItem(), definitionSchema: "semantic-differential/v2" }),
            ["definition-schema-mismatch definitionSchema"]);
    });

    it("refuses an item that is not an object, or of an unknown type", () => {
        assert.deepEqual(refusal(null), [`${SHAPE_ERROR_CODES.INVALID_ITEM} `]);
        assert.deepEqual(refusal([sdItem()]), [`${SHAPE_ERROR_CODES.INVALID_ITEM} `]);
        assert.deepEqual(refusal({ ...sdItem(), type: "essay" }), ["unknown-type type"]);
    });

    it("refuses the rankable list, which is not available, even when valid", () => {
        assert.equal(registry.validateItemDefinition(rlItem()).shapeErrors.length, 0);
        assert.deepEqual(refusal(rlItem()), [`${RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE} type`]);
    });

    it("refuses an item whose key is not a key", () => {
        for (const key of [undefined, "", "0B8F3C52-4A1E-4C6B-9D2A-7E5F1A3B9C0D", 12]) {
            assert.deepEqual(refusal({ ...sdItem(), key }), ["invalid-key key"], String(key));
        }
    });
});

describe("responseStatistics: semantic differential (#1366)", () => {
    function stats(responses, definition = sdDefinition({ points: 5 })) {
        return registry.responseStatistics({
            itemType: SEMANTIC_DIFFERENTIAL, definition, responses,
        });
    }

    it("reports an empty distribution and no figures without responses", () => {
        const expected = {
            count:                  0,
            completeCount:          0,
            distribution:           [1, 2, 3, 4, 5].map(value => ({ value, count: 0 })),
            mean:                   null,
            standardDeviation:      null,
            coefficientOfVariation: null,
        };
        assert.deepEqual(stats([]), expected);
        assert.deepEqual(registry.responseStatistics({
            itemType: SEMANTIC_DIFFERENTIAL, definition: sdDefinition({ points: 5 }),
        }), expected);
    });

    it("counts each point, and computes the mean and the dispersion", () => {
        const result = stats([
            { value: 2, justification: "a" },
            { value: 4, justification: "b" },
            { value: 4 },
            { value: 5, justification: "  " },
        ]);
        assert.equal(result.count, 4);
        assert.deepEqual(result.distribution.map(({ count }) => count), [0, 1, 0, 2, 1]);
        assert.equal(result.mean, 3.75);
        const deviation = Math.sqrt(((2 - 3.75) ** 2 + 2 * (4 - 3.75) ** 2 + (5 - 3.75) ** 2) / 4);
        assert.equal(result.standardDeviation, deviation);
        assert.equal(result.coefficientOfVariation, deviation / 3.75);
    });

    it("counts as complete only responses with a justification when one is required", () => {
        const responses = [
            { value: 1, justification: "why" },
            { value: 2 },
            { value: 3, justification: " " },
        ];
        assert.equal(stats(responses).completeCount, 1);
        const optional = sdDefinition({
            points:                                5,
            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       0,
        });
        assert.equal(stats(responses, optional).completeCount, 3);
    });

    it("leaves out bodies whose value is not on the scale", () => {
        const result = stats([{ value: 3 }, { value: 6 }, { value: 0 }, { value: 2.5 }, null]);
        assert.equal(result.count, 1);
        assert.equal(result.mean, 3);
        assert.equal(result.standardDeviation, 0);
    });

    it("refuses an unknown or unavailable type, and an invalid definition", () => {
        assert.throws(() => registry.responseStatistics({
            itemType: "essay", definition: {}, responses: [],
        }), { name: "ItemTypeRuntimeError", code: RUNTIME_ERROR_CODES.UNKNOWN_TYPE });
        assert.throws(() => registry.responseStatistics({
            itemType: RANKABLE_LIST, definition: rlItem().definition, responses: [],
        }), { name: "ItemTypeRuntimeError", code: RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE });
        assert.throws(() => stats([], sdDefinition({ points: -1 })),
            { name: "ItemTypeRuntimeError", code: RUNTIME_ERROR_CODES.INVALID_DEFINITION });
    });
});

describe("report rows: semantic differential (#1366, #1375)", () => {
    it("names the item's own columns, none of them a common column or the item text", () => {
        const columns = registry.reportColumns(SEMANTIC_DIFFERENTIAL);
        assert.deepEqual(columns, [
            "left_pole", "right_pole", "max_scale_range", "selected_value", "comment",
        ]);
        assert.deepEqual(columns.filter(column => RESPONSES_REPORT_COMMON_COLUMNS.includes(column)), []);
        assert.ok(!columns.includes("question_text"));
        assert.ok(Object.isFrozen(columns));
    });

    it("gives a response's values: poles, scale, value and comment", () => {
        assert.deepEqual(registry.reportRow({
            itemType:   SEMANTIC_DIFFERENTIAL,
            definition: sdDefinition(),
            body:       { value: 6, justification: FIVE_WORDS },
        }), {
            left_pole:       "Unfair",
            right_pole:      "Fair",
            max_scale_range: 7,
            selected_value:  6,
            comment:         FIVE_WORDS,
        });
    });

    it("gives a null comment without a justification", () => {
        const row = registry.reportRow({
            itemType: SEMANTIC_DIFFERENTIAL, definition: sdDefinition(), body: { value: 2 },
        });
        assert.equal(row.comment, null);
        assert.equal(row.selected_value, 2);
    });

    it("refuses the rankable list and unknown types", () => {
        assert.throws(() => registry.reportColumns(RANKABLE_LIST),
            { code: RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE });
        assert.throws(() => registry.reportColumns("essay"),
            { code: RUNTIME_ERROR_CODES.UNKNOWN_TYPE });
        assert.throws(() => registry.reportRow({
            itemType: RANKABLE_LIST, definition: rlItem().definition, body: {},
        }), { code: RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE });
    });
});

describe("item text (#1375)", () => {
    it("is a semantic differential's question with Markdown rendered as plain text", () => {
        assert.equal(registry.itemText({
            itemType:   SEMANTIC_DIFFERENTIAL,
            definition: sdDefinition({ q_text: "**¿Qué harías?**\\\nPiensa en *Sebastián*." }),
        }), "¿Qué harías?\nPiensa en Sebastián.");
    });

    it("keeps a plain-text question exactly as written", () => {
        const definition = sdDefinition({ q_text: "  Is it **fair**?  " });
        delete definition.q_text_content_type;
        assert.equal(registry.itemText({ itemType: SEMANTIC_DIFFERENTIAL, definition }),
            "  Is it **fair**?  ");
        assert.equal(registry.itemText({
            itemType:   SEMANTIC_DIFFERENTIAL,
            definition: sdDefinition({ q_text: "1. one", q_text_content_type: "text/plain" }),
        }), "1. one");
    });

    it("is a rankable list's prompt as plain text, empty without one", () => {
        assert.equal(rankableListItemText({ ...rlItem().definition, q_text:              "Order *them*",
            q_text_content_type: "text/markdown" }), "Order them");
        assert.equal(rankableListItemText({ ...rlItem().definition, q_text: "Order *them*" }),
            "Order *them*");
        assert.equal(rankableListItemText(rlItem().definition), "");
    });

    it("refuses the unavailable rankable list, unknown types and an invalid definition", () => {
        assert.throws(() => registry.itemText({
            itemType: RANKABLE_LIST, definition: rlItem().definition,
        }), { name: "ItemTypeRuntimeError", code: RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE });
        assert.throws(() => registry.itemText({ itemType: "essay", definition: {} }),
            { code: RUNTIME_ERROR_CODES.UNKNOWN_TYPE });
        assert.throws(() => registry.itemText({
            itemType: SEMANTIC_DIFFERENTIAL, definition: sdDefinition({ points: -1 }),
        }), { code: RUNTIME_ERROR_CODES.INVALID_DEFINITION });
    });
});

describe("the default registry's runtime (#1366)", () => {
    it("is the registry over canonical-schemas/items", () => {
        const instance = materializeItem(sdItem());
        assert.equal(instance.itemType, SEMANTIC_DIFFERENTIAL);
        assert.equal(validateResponse({
            itemType:   instance.itemType,
            definition: instance.definition,
            body:       { value: 4, justification: FIVE_WORDS },
        }).ok, true);
        assert.equal(responseStatistics({
            itemType: instance.itemType, definition: instance.definition, responses: [{ value: 4 }],
        }).count, 1);
        assert.equal(reportColumns(SEMANTIC_DIFFERENTIAL).length, 5);
        assert.equal(itemText({
            itemType: instance.itemType, definition: instance.definition,
        }), "Is it fair?");
        assert.equal(reportRow({
            itemType: instance.itemType, definition: instance.definition, body: { value: 4 },
        }).selected_value, 4);
        assert.equal(getItemTypeRegistry().getItemType(SEMANTIC_DIFFERENTIAL).responseSchema,
            SEMANTIC_DIFFERENTIAL_RESPONSE_SCHEMA);
        assert.equal(getItemTypeRegistry().getItemType(RANKABLE_LIST).responseSchema, null);
    });
});

describe("response schema loading (#1366)", () => {
    const temporaryRoots = [];

    after(() => {
        for (const root of temporaryRoots) {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    function copyOfSchemaRoot() {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "item-type-response-schemas-"));
        temporaryRoots.push(root);
        fs.cpSync(fileURLToPath(DEFAULT_ITEM_SCHEMA_ROOT), root, { recursive: true });
        return root;
    }

    const sdEntry = () => registry.getItemType(SEMANTIC_DIFFERENTIAL);

    it("finds a response schema's file from its id, <type>-response/v<n>", () => {
        assert.deepEqual(responseSchemaFile("semantic-differential-response/v1"), {
            type: SEMANTIC_DIFFERENTIAL,
            file: "semantic-differential/response-v1.schema.json",
        });
        for (const id of ["semantic-differential/v1", "semantic-differential-response",
            "semantic-differential-response/v0", "-response/v1", "../x-response/v1"]) {
            assert.throws(() => responseSchemaFile(id), /not a response schema id/, id);
        }
    });

    it("names the type and the file when a response schema is missing", () => {
        const root = copyOfSchemaRoot();
        fs.rmSync(path.join(root, "semantic-differential", "response-v1.schema.json"));
        assert.throws(() => createItemTypeRegistry({ schemaRoot: root }), error => {
            assert.ok(error instanceof ItemTypeSchemaError);
            assert.equal(error.code, SCHEMA_LOAD_ERROR_CODES.MISSING);
            assert.equal(error.type, SEMANTIC_DIFFERENTIAL);
            assert.match(error.message, /response schema/);
            assert.match(error.message, /response-v1\.schema\.json/);
            return true;
        });
    });

    it("refuses an entry whose response schema belongs to another type", () => {
        assert.throws(() => createItemTypeRegistry({
            entries: [{ ...sdEntry(), responseSchema: "rankable-list-response/v1" }],
        }), /declares the response schema of "rankable-list"/);
    });

    it("refuses an available entry without a response schema or a runtime function", () => {
        assert.throws(() => createItemTypeRegistry({
            entries: [{ ...sdEntry(), responseSchema: null }],
        }), /is available but does not declare responseSchema/);
        assert.throws(() => createItemTypeRegistry({
            entries: [{ ...sdEntry(), statistics: undefined, reportColumns: undefined }],
        }), /does not declare statistics, reportColumns/);
        assert.throws(() => createItemTypeRegistry({
            entries: [{ ...sdEntry(), itemText: undefined }],
        }), /does not declare itemText/);
    });
});
