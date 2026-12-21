import assert from "node:assert/strict";
import test from "node:test";
import {
    assertInvalid,
    assertValid,
    compile,
    objectSubschemas,
    readExamples,
    readJson,
    v1TextContentTypes,
} from "../../design/__tests__/schema-test-support.mjs";

// The item type schemas of design v2 (#1322, epic #1321); see
// canonical-schemas/items/README.md. A schema id <type>/<kind>-v<n> lives at
// items/<type>/<kind>-v<n>.schema.json, and its examples at
// items/<type>/examples/<kind>-v<n>/{valid,invalid}/.
const ITEMS_URL = new URL("../", import.meta.url);

// Where each invalid example fails: [instanceLocation, keyword]. Every file
// of an invalid directory needs an entry.
const SCHEMAS = Object.freeze({
    "semantic-differential/definition-v1": {
        "fractional-points.json":    ["#/points", "type"],
        "missing-points.json":       ["#", "required"],
        "negative-min-length.json":  ["#/min_just_length", "minimum"],
        "negative-points.json":      ["#/points", "minimum"],
        "null-pole.json":            ["#/l_pole", "type"],
        "unknown-content-type.json": ["#/q_text_content_type", "enum"],
        "v1-ans-format.json":        ["#", "additionalProperties"],
        "v1-values.json":            ["#", "additionalProperties"],
    },
    "semantic-differential/response-v1": {
        "fractional-value.json":     ["#/value", "type"],
        "missing-value.json":        ["#", "required"],
        "unknown-field.json":        ["#", "additionalProperties"],
        "v1-selection-fields.json":  ["#", "additionalProperties"],
        "value-zero.json":           ["#/value", "minimum"],
    },
    "rankable-list/definition-v1": {
        "element-key-not-uuid-v4.json":       ["#/elements/0/key", "pattern"],
        "element-missing-justify-order.json": ["#/elements/2", "required"],
        "element-missing-key.json":           ["#/elements/1", "required"],
        "element-v1-role-fields.json":        ["#/elements/0", "additionalProperties"],
        "missing-elements.json":              ["#", "required"],
        "negative-min-length.json":           ["#/elements/0/min_just_length", "minimum"],
        "v1-roles.json":                      ["#", "additionalProperties"],
    },
});

function schemaUrl(id) {
    return new URL(`${id}.schema.json`, ITEMS_URL);
}

function examplesUrl(id, outcome) {
    const [type, kind] = id.split("/");
    return new URL(`${type}/examples/${kind}/${outcome}/`, ITEMS_URL);
}

const validators = Object.fromEntries(
    Object.keys(SCHEMAS).map(id => [id, compile(readJson(schemaUrl(id)))])
);

function example(id, file) {
    const found = readExamples(examplesUrl(id, "valid")).find(entry => entry.file === file);
    assert.ok(found, `missing example ${id}/valid/${file}`);
    return structuredClone(found.document);
}

// ─── Every schema ────────────────────────────────────────────────────────────

for (const [id, failures] of Object.entries(SCHEMAS)) {
    test(`${id} is a draft 2020-12 schema with the repository's $id convention`, () => {
        const schema = readJson(schemaUrl(id));
        assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
        assert.equal(schema.$id, `https://schemas.ethicapp.local/items/${id}.schema.json`);
        for (const { pointer, subschema } of objectSubschemas(schema)) {
            assert.equal(subschema.additionalProperties, false, `${pointer} should set additionalProperties: false`);
        }
        if (schema.$defs?.textContentType) {
            assert.deepEqual(schema.$defs.textContentType.enum, v1TextContentTypes());
        }
    });

    test(`${id} validates every valid example`, () => {
        const valid = readExamples(examplesUrl(id, "valid"));
        assert.ok(valid.length > 0, `${id} has no valid example`);
        for (const { file, document } of valid) {
            assertValid(validators[id], document, `${id}/valid/${file}`);
        }
    });

    test(`${id} rejects every invalid example where it is expected to`, () => {
        const invalid = readExamples(examplesUrl(id, "invalid"));
        assert.deepEqual(invalid.map(entry => entry.file), Object.keys(failures).sort());
        for (const { file, document } of invalid) {
            const [instanceLocation, keyword] = failures[file];
            assertInvalid(validators[id], document, `${id}/invalid/${file}`, { instanceLocation, keyword });
        }
    });
}

// ─── semantic-differential/v1 ────────────────────────────────────────────────

const SD_DEFINITION = "semantic-differential/definition-v1";
const SD_RESPONSE = "semantic-differential/response-v1";
const RANKABLE_LIST = "rankable-list/definition-v1";

test("a semantic-differential definition is flat, with v1 names and points", () => {
    const schema = readJson(schemaUrl(SD_DEFINITION));
    assert.deepEqual(Object.keys(schema.properties).sort(), [
        "just_required",
        "justification_minimum_length_required",
        "l_pole",
        "min_just_length",
        "points",
        "q_text",
        "q_text_content_type",
        "r_pole",
    ]);
    assert.deepEqual(schema.required, [
        "q_text",
        "l_pole",
        "r_pole",
        "points",
        "just_required",
        "justification_minimum_length_required",
        "min_just_length",
    ]);
});

test("a semantic-differential definition leaves completeness to the registry (decision B)", () => {
    const definition = example(SD_DEFINITION, "justified-with-minimum-length.json");
    // Each of these breaks a v1 rule (ethicapp-v1.schema.json, ans_format),
    // which the registry reports as incompleteness.
    for (const change of [
        { points: 1 },
        { just_required: false, justification_minimum_length_required: false, min_just_length: 20 },
        { just_required: false, justification_minimum_length_required: true, min_just_length: 20 },
        { just_required: true, justification_minimum_length_required: true, min_just_length: 2 },
        { q_text: "", l_pole: "", r_pole: "" },
    ]) {
        assertValid(validators[SD_DEFINITION], { ...definition, ...change }, `definition ${JSON.stringify(change)}`);
    }
});

test("a semantic-differential response leaves the definition's limits to the registry", () => {
    // A value beyond the definition's points, or a justification shorter than
    // its minimum, depends on the definition: the registry checks both.
    assertValid(validators[SD_RESPONSE], { value: 99, justification: "ok" }, "a value of 99");
});

// ─── rankable-list/v1 ────────────────────────────────────────────────────────

test("a rankable-list definition requires its elements and their settings", () => {
    const schema = readJson(schemaUrl(RANKABLE_LIST));
    assert.deepEqual(schema.required, ["elements"]);
    assert.deepEqual(schema.$defs.element.required,
        ["key", "name", "just_required", "justify_order", "min_just_length"]);
});

test("a rankable-list definition leaves element key uniqueness and completeness to the registry", () => {
    const definition = example(RANKABLE_LIST, "three-elements.json");
    definition.elements[1].key = definition.elements[0].key;
    definition.elements[2].name = "";
    definition.elements[2].justify_order = true;
    assertValid(validators[RANKABLE_LIST], definition, "a repeated element key, an empty name, an order justification without just_required");
});
