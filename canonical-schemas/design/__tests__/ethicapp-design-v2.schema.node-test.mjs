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
} from "./schema-test-support.mjs";

// The ethicapp-design/v2 schema (#1322, epic #1321); see
// canonical-schemas/design/README.md.
const DESIGN_URL = new URL("../", import.meta.url);
const ITEMS_URL = new URL("../items/", DESIGN_URL);
const EXAMPLES_URL = new URL("examples/ethicapp-design-v2/", DESIGN_URL);

const schema = readJson(new URL("ethicapp-design-v2.schema.json", DESIGN_URL));
const validator = compile(schema);

const examples = directory => readExamples(new URL(`${directory}/`, EXAMPLES_URL));

function example(file) {
    const found = examples("valid").find(entry => entry.file === file);
    assert.ok(found, `missing example valid/${file}`);
    return structuredClone(found.document);
}

// ─── Key references ──────────────────────────────────────────────────────────

/**
 * The rules on keys that JSON Schema cannot express (README, "Keys and
 * references"). Returns one { rule, location } per broken reference, with a
 * JSON pointer as location; an empty list when the design keeps them all. The
 * document must already have the v2 shape.
 *
 * - unique-key: phase and item keys share one key space, and each is unique
 *   within the design.
 * - previous-phase-not-earlier: each prevPhasesResponse entry is the key of a
 *   phase that comes before this one.
 * - context-item-not-in-phase: each externalServices.contextItemKeys entry is
 *   the key of an item of the same phase.
 */
function keyReferenceErrors(design) {
    const errors = [];
    const seen = new Set();
    const claim = (key, location) => {
        if (seen.has(key)) {
            errors.push({ rule: "unique-key", location });
        }
        seen.add(key);
    };

    const earlierPhaseKeys = new Set();
    for (const [phaseIndex, phase] of design.phases.entries()) {
        const phaseLocation = `#/phases/${phaseIndex}`;
        claim(phase.key, `${phaseLocation}/key`);
        for (const [itemIndex, item] of phase.items.entries()) {
            claim(item.key, `${phaseLocation}/items/${itemIndex}/key`);
        }

        for (const [index, key] of phase.prevPhasesResponse.entries()) {
            if (!earlierPhaseKeys.has(key)) {
                errors.push({
                    rule:     "previous-phase-not-earlier",
                    location: `${phaseLocation}/prevPhasesResponse/${index}`,
                });
            }
        }

        const phaseItemKeys = new Set(phase.items.map(item => item.key));
        for (const [index, key] of (phase.externalServices?.contextItemKeys ?? []).entries()) {
            if (!phaseItemKeys.has(key)) {
                errors.push({
                    rule:     "context-item-not-in-phase",
                    location: `${phaseLocation}/externalServices/contextItemKeys/${index}`,
                });
            }
        }

        earlierPhaseKeys.add(phase.key);
    }
    return errors;
}

// ─── Schema conventions ──────────────────────────────────────────────────────

test("ethicapp-design-v2 is a draft 2020-12 schema with the repository's $id convention", () => {
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.equal(schema.$id, "https://schemas.ethicapp.local/design/ethicapp-design-v2.schema.json");
    assert.equal(schema.properties.schemaVersion.const, "ethicapp-design/v2");
});

test("every object of ethicapp-design-v2 is closed", () => {
    for (const { pointer, subschema } of objectSubschemas(schema)) {
        assert.equal(subschema.additionalProperties, false, `${pointer} should set additionalProperties: false`);
    }
});

test("ethicapp-design-v2 keeps the text content types of v1", () => {
    assert.deepEqual(schema.$defs.textContentType.enum, v1TextContentTypes());
});

test("ethicapp-design-v2 keeps no v1 field outside phases", () => {
    for (const field of ["type", "valid", "public", "locked", "userOwned", "metainfo", "roles"]) {
        assert.equal(field in schema.properties, false, `${field} should not be a v2 field`);
    }
});

// ─── Examples ────────────────────────────────────────────────────────────────

test("every valid example has the v2 shape and keeps the key references", () => {
    const valid = examples("valid");
    assert.ok(valid.length > 0);
    for (const { file, document } of valid) {
        assertValid(validator, document, `valid/${file}`);
        assert.deepEqual(keyReferenceErrors(document), [], `valid/${file} should keep its key references`);
    }
});

test("an example with mixed item types validates", () => {
    const design = example("mixed-item-types.json");
    const types = new Set(design.phases.flatMap(phase => phase.items.map(item => item.type)));
    assert.deepEqual([...types].sort(), ["rankable-list", "semantic-differential"]);
    assertValid(validator, design, "mixed-item-types.json");
});

test("a phase may leave its instructions off, and hasInstructions is optional (#1491)", () => {
    assert.deepEqual(schema.$defs.phase.properties.hasInstructions, {
        description: schema.$defs.phase.properties.hasInstructions.description,
        type:        "boolean",
    });
    assert.equal(schema.$defs.phase.required.includes("hasInstructions"), false);
    const design = example("optional-instructions.json");
    assert.deepEqual(design.phases.map(phase => phase.hasInstructions), [false, true]);
    assert.notEqual(design.phases[0].instructions.trim(), "", "the text of a phase without instructions is kept");
    assertValid(validator, design, "optional-instructions.json");
});

// Where each invalid-shape example fails. Every file of the directory needs
// an entry, so that an example cannot fail for a reason nobody intended.
const SHAPE_FAILURES = Object.freeze({
    "definition-schema-without-version.json": ["#/phases/0/items/0/definitionSchema", "pattern"],
    "has-instructions-not-boolean.json":      ["#/phases/0/hasInstructions", "type"],
    "item-key-not-uuid-v4.json":              ["#/phases/0/items/0/key", "pattern"],
    "item-type-not-an-id.json":               ["#/phases/0/items/0/type", "pattern"],
    "missing-item-definition.json":           ["#/phases/0/items/0", "required"],
    "missing-item-key.json":                  ["#/phases/0/items/1", "required"],
    "missing-phase-key.json":                 ["#/phases/1", "required"],
    "previous-phase-as-index.json":           ["#/phases/1/prevPhasesResponse/0", "type"],
    "unknown-external-services-field.json":   ["#/phases/1/externalServices", "additionalProperties"],
    "unknown-item-field.json":                ["#/phases/0/items/0", "additionalProperties"],
    "unknown-phase-field.json":               ["#/phases/0", "additionalProperties"],
    "unknown-root-field.json":                ["#", "additionalProperties"],
    "upper-case-key.json":                    ["#/phases/0/key", "pattern"],
    "v1-metainfo.json":                       ["#", "additionalProperties"],
    "v1-schema-version.json":                 ["#/schemaVersion", "const"],
});

test("every invalid-shape example fails where it is expected to", () => {
    const invalid = examples("invalid-shape");
    assert.deepEqual(invalid.map(entry => entry.file), Object.keys(SHAPE_FAILURES).sort());
    for (const { file, document } of invalid) {
        const [instanceLocation, keyword] = SHAPE_FAILURES[file];
        assertInvalid(validator, document, `invalid-shape/${file}`, { instanceLocation, keyword });
    }
});

// The rule each invalid-references example breaks, and where.
const REFERENCE_FAILURES = Object.freeze({
    "context-item-key-is-a-phase-key.json":    ["context-item-not-in-phase", "#/phases/1/externalServices/contextItemKeys/0"],
    "context-item-key-unknown.json":           ["context-item-not-in-phase", "#/phases/1/externalServices/contextItemKeys/0"],
    "context-item-of-another-phase.json":      ["context-item-not-in-phase", "#/phases/1/externalServices/contextItemKeys/1"],
    "duplicate-item-key.json":                 ["unique-key", "#/phases/1/items/1/key"],
    "item-key-is-a-phase-key.json":            ["unique-key", "#/phases/0/items/1/key"],
    "previous-phase-is-a-later-phase.json":    ["previous-phase-not-earlier", "#/phases/0/prevPhasesResponse/0"],
    "previous-phase-is-an-item-key.json":      ["previous-phase-not-earlier", "#/phases/1/prevPhasesResponse/0"],
    "previous-phase-is-the-phase-itself.json": ["previous-phase-not-earlier", "#/phases/1/prevPhasesResponse/0"],
});

test("every invalid-references example has the v2 shape and breaks one key reference", () => {
    const invalid = examples("invalid-references");
    assert.deepEqual(invalid.map(entry => entry.file), Object.keys(REFERENCE_FAILURES).sort());
    for (const { file, document } of invalid) {
        assertValid(validator, document, `invalid-references/${file}`);
        const [rule, location] = REFERENCE_FAILURES[file];
        assert.deepEqual(keyReferenceErrors(document), [{ rule, location }], `invalid-references/${file}`);
    }
});

const itemValidators = new Map();

function itemValidatorFor(definitionSchema) {
    if (!itemValidators.has(definitionSchema)) {
        const [type, version] = definitionSchema.split("/");
        const url = new URL(`${type}/definition-${version}.schema.json`, ITEMS_URL);
        itemValidators.set(definitionSchema, compile(readJson(url)));
    }
    return itemValidators.get(definitionSchema);
}

function assertDefinitionsFollowTheirSchemas(document, label) {
    for (const phase of document.phases) {
        for (const item of phase.items) {
            assert.ok(item.definitionSchema.startsWith(`${item.type}/`),
                `${label}: ${item.definitionSchema} is not a schema of ${item.type}`);
            assertValid(itemValidatorFor(item.definitionSchema), item.definition, `${label}: item ${item.key}`);
        }
    }
}

test("the definitions in the valid examples follow the schemas their items name", () => {
    for (const { file, document } of examples("valid")) {
        assertDefinitionsFollowTheirSchemas(document, file);
    }
});

// ─── Canonical seeds (#1328) ─────────────────────────────────────────────────

// The schema side of the seed check: the v2 schema, the key references and
// the item definition schemas. The item type registry's own rules and
// completeness are application code, checked by the backend suite
// (ethicapp/backend/scripts/__tests__/canonical-design-seed.node-test.mjs).
test("every canonical seed design has the v2 shape, keeps its key references and its definitions' schemas", () => {
    const manifest = readJson(new URL("../../database/seeds/canonical-activities/manifest.json", DESIGN_URL));
    assert.equal(manifest.version, 2);
    assert.ok(manifest.activities.length > 0, "the seed manifest has designs");
    for (const { key, design } of manifest.activities) {
        assertValid(validator, design, key);
        assert.deepEqual(keyReferenceErrors(design), [], `${key} should keep its key references`);
        assertDefinitionsFollowTheirSchemas(design, key);
    }
});

// ─── Shape rules ─────────────────────────────────────────────────────────────

test("a design keeps empty texts, empty phases and no phases (decision B)", () => {
    const design = example("mixed-item-types.json");
    design.title = "";
    design.description = "";
    design.phases[0].instructions = "";
    design.phases[1].items = [];
    delete design.phases[1].externalServices;
    assertValid(validator, design, "empty texts and a phase with no item");
    assertValid(validator, { schemaVersion: "ethicapp-design/v2", title: "", phases: [] }, "no phases");
});

test("a design requires its title, its phases and its schema version", () => {
    const design = example("no-phases.json");
    for (const field of ["schemaVersion", "title", "phases"]) {
        const copy = structuredClone(design);
        delete copy[field];
        assertInvalid(validator, copy, `a design without ${field}`, { instanceLocation: "#", keyword: "required" });
    }
});

test("a phase requires every setting except its content type, duration and AI services", () => {
    const design = example("mixed-item-types.json");
    const required = ["key", "mode", "chat", "anonymous", "stdntAmount", "grouping_algorithm",
        "instructions", "prevPhasesResponse", "items"];
    assert.deepEqual(schema.$defs.phase.required, required);
    for (const field of required) {
        const copy = structuredClone(design);
        delete copy.phases[1][field];
        assertInvalid(validator, copy, `a phase without ${field}`, { instanceLocation: "#/phases/1", keyword: "required" });
    }
    for (const field of ["instructionsContentType", "durationMinutes", "externalServices"]) {
        const copy = structuredClone(design);
        delete copy.phases[0][field];
        delete copy.phases[1][field];
        assertValid(validator, copy, `phases without ${field}`);
    }
});

test("phase settings keep the v1 ranges", () => {
    const withPhase = change => {
        const design = example("mixed-item-types.json");
        Object.assign(design.phases[0], change);
        return design;
    };
    for (const [change, keyword] of [
        [{ mode: "pairs" }, "enum"],
        [{ stdntAmount: 0 }, "minimum"],
        [{ grouping_algorithm: "by-answer" }, "enum"],
        [{ instructionsContentType: "text/html" }, "enum"],
        [{ durationMinutes: 0 }, "minimum"],
        [{ durationMinutes: 181 }, "maximum"],
        [{ durationMinutes: null }, "type"],
        [{ chat: "yes" }, "type"],
    ]) {
        const [field] = Object.keys(change);
        assertInvalid(validator, withPhase(change), `phase ${JSON.stringify(change)}`,
            { instanceLocation: `#/phases/0/${field}`, keyword });
    }
    assertValid(validator, withPhase({ durationMinutes: 180, grouping_algorithm: "random" }), "the longest phase");
});

test("an item requires its key, type, definition schema and definition", () => {
    const design = example("mixed-item-types.json");
    for (const field of ["key", "type", "definitionSchema", "definition"]) {
        const copy = structuredClone(design);
        delete copy.phases[1].items[0][field];
        assertInvalid(validator, copy, `an item without ${field}`,
            { instanceLocation: "#/phases/1/items/0", keyword: "required" });
    }
});

test("an item's type is any item type id, and its definition is left to the registry", () => {
    const design = example("mixed-item-types.json");
    design.phases[0].items[0] = {
        key:              "0c66b04f-9e2c-4ddf-9c55-739d1f7f0e87",
        type:             "open-response",
        definitionSchema: "open-response/v2",
        definition:       { prompt: "Any shape" },
    };
    assertValid(validator, design, "an item type the design schema does not know");

    design.phases[0].items[0].definition = ["not", "an", "object"];
    assertInvalid(validator, design, "a definition that is not an object",
        { instanceLocation: "#/phases/0/items/0/definition", keyword: "type" });
});

test("AI service settings stay closed and name items by key", () => {
    const withServices = externalServices => {
        const design = example("mixed-item-types.json");
        design.phases[1].externalServices = externalServices;
        return design;
    };
    const location = "#/phases/1/externalServices";

    assertValid(validator, withServices({}), "no AI service settings");
    assertValid(validator, withServices({ enabledServiceIds: ["polyadic"], contextItemKeys: [] }),
        "every item as context");
    assertInvalid(validator, withServices({ contextItemKeys: [0] }), "an item position as context",
        { instanceLocation: `${location}/contextItemKeys/0`, keyword: "type" });
    const key = "1ed38897-0909-46a4-a645-45bbf1346c6c";
    assertInvalid(validator, withServices({ contextItemKeys: [key, key] }), "a repeated context item",
        { instanceLocation: `${location}/contextItemKeys`, keyword: "uniqueItems" });
    assertInvalid(validator, withServices({ configurations: { polyadic: { rules: { strict: true } } } }),
        "a configuration value that is not a scalar",
        { instanceLocation: `${location}/configurations/polyadic/rules`, keyword: "type" });
    assertInvalid(validator, withServices({ enabledServiceIds: [""] }), "an empty service id",
        { instanceLocation: `${location}/enabledServiceIds/0`, keyword: "minLength" });
});

test("keys are lower-case UUIDs v4", () => {
    const withKey = key => {
        const design = example("no-phases.json");
        design.phases = [{
            ...example("mixed-item-types.json").phases[0],
            key,
        }];
        return design;
    };
    assertValid(validator, withKey(crypto.randomUUID()), "a key from crypto.randomUUID()");
    for (const key of [
        "51784088-80fa-1259-87ae-a6ab081854b7", // version 1
        "51784088-80fa-4259-c7ae-a6ab081854b7", // not the RFC 9562 variant
        "51784088-80FA-4259-87AE-A6AB081854B7", // upper case
        "{51784088-80fa-4259-87ae-a6ab081854b7}",
        "1",
    ]) {
        assertInvalid(validator, withKey(key), `key ${key}`, { instanceLocation: "#/phases/0/key", keyword: "pattern" });
    }
});

test("the key reference check reports every broken reference of a design", () => {
    const design = example("mixed-item-types.json");
    const [first, second] = design.phases;
    first.prevPhasesResponse = [second.key];
    second.items[0].key = first.items[0].key;
    second.externalServices.contextItemKeys = [first.key];
    assert.deepEqual(keyReferenceErrors(design), [
        { rule: "previous-phase-not-earlier", location: "#/phases/0/prevPhasesResponse/0" },
        { rule: "unique-key", location: "#/phases/1/items/0/key" },
        { rule: "context-item-not-in-phase", location: "#/phases/1/externalServices/contextItemKeys/0" },
    ]);
});
