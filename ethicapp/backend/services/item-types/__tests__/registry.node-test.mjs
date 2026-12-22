import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, describe, it } from "node:test";

import {
    COMPLETENESS_ERROR_CODES,
    DEFAULT_ITEM_SCHEMA_ROOT,
    ItemTypeSchemaError,
    RANKABLE_LIST,
    SCHEMA_LOAD_ERROR_CODES,
    SEMANTIC_DIFFERENTIAL,
    SHAPE_ERROR_CODES,
    createItemTypeRegistry,
} from "../index.js";
import { definitionSchemaFile } from "../item-type-schemas.js";
import { ITEM_LIMITS_PER_PHASE } from "../../../../common/modules/item-type-limits.js";

// Fixture schemas follow the contract of #1322 until its schemas reach main.
// ITEM_SCHEMA_ROOT points the same tests at another copy, for example the
// real canonical-schemas/items/ of a #1322 checkout.
const FIXTURE_ROOT = new URL("./fixtures/items/", import.meta.url);
const SCHEMA_ROOT = process.env.ITEM_SCHEMA_ROOT ?? FIXTURE_ROOT;

const registry = createItemTypeRegistry({ schemaRoot: SCHEMA_ROOT });

const KEY_A = "0b8f3c52-4a1e-4c6b-9d2a-7e5f1a3b9c0d";
const KEY_B = "5d2e8a71-3c4f-4b9e-8a1d-2f6c7b0e9d13";
const KEY_C = "9a7c1e3f-6b2d-4e8a-b5c9-0d1f2e3a4b5c";

function sdItem(definition = {}) {
    return {
        key:              KEY_A,
        type:             SEMANTIC_DIFFERENTIAL,
        definitionSchema: "semantic-differential/v1",
        definition:       {
            q_text:                                "Is it fair?",
            q_text_content_type:                   "text/plain",
            l_pole:                                "Unfair",
            r_pole:                                "Fair",
            points:                                7,
            just_required:                         true,
            justification_minimum_length_required: true,
            min_just_length:                       5,
            ...definition,
        },
    };
}

function element(key, name = "An element") {
    return { key, name, just_required: false, justify_order: false, min_just_length: 0 };
}

function rlItem(elements = [element(KEY_A), element(KEY_B)]) {
    return {
        key:              KEY_C,
        type:             RANKABLE_LIST,
        definitionSchema: "rankable-list/v1",
        definition:       { elements },
    };
}

function codesAndPaths(errors) {
    return errors.map(({ code, path: errorPath }) => ({ code, path: errorPath }));
}

describe("item type registry (#1323)", () => {
    it("lists the semantic differential and the rankable list", () => {
        assert.deepEqual(registry.types, [SEMANTIC_DIFFERENTIAL, RANKABLE_LIST]);
        const sd = registry.getItemType(SEMANTIC_DIFFERENTIAL);
        assert.equal(sd.definitionSchema, "semantic-differential/v1");
        assert.equal(sd.available, true);
        assert.equal(typeof sd.rules, "function");
        assert.equal(typeof sd.schema, "object");
        const rl = registry.getItemType(RANKABLE_LIST);
        assert.equal(rl.definitionSchema, "rankable-list/v1");
        assert.equal(rl.available, false);
        assert.equal(registry.getItemType("ranking"), null);
        assert.equal(registry.getItemType(undefined), null);
    });

    it("reports availability: the rankable list is not available (decision D)", () => {
        assert.equal(registry.isAvailable(SEMANTIC_DIFFERENTIAL), true);
        assert.equal(registry.isAvailable(RANKABLE_LIST), false);
        assert.equal(registry.isAvailable("open-question"), false);
    });

    it("finds no error in a complete semantic differential", () => {
        assert.deepEqual(registry.validateItemDefinition(sdItem()), {
            shapeErrors:        [],
            completenessErrors: [],
            available:          true,
        });
        const withoutContentType = sdItem();
        delete withoutContentType.definition.q_text_content_type;
        assert.deepEqual(registry.validateItemDefinition(withoutContentType).shapeErrors, []);
    });

    it("finds no error in a complete rankable list, and reports it as not available", () => {
        assert.deepEqual(registry.validateItemDefinition(rlItem()), {
            shapeErrors:        [],
            completenessErrors: [],
            available:          false,
        });
    });
});

describe("shape errors (#1323)", () => {
    it("refuses an item that is not an object", () => {
        for (const item of [null, undefined, "item", 1, []]) {
            const result = registry.validateItemDefinition(item);
            assert.deepEqual(result.shapeErrors, [{ code: SHAPE_ERROR_CODES.INVALID_ITEM, path: "" }]);
            assert.deepEqual(result.completenessErrors, []);
            assert.equal(result.available, false);
        }
    });

    it("refuses an unknown type, which is not available", () => {
        for (const type of ["semantic_differential", "ranking", "", undefined, 3]) {
            const result = registry.validateItemDefinition({ ...sdItem(), type });
            assert.deepEqual(result, {
                shapeErrors:        [{ code: SHAPE_ERROR_CODES.UNKNOWN_TYPE, path: "type" }],
                completenessErrors: [],
                available:          false,
            }, JSON.stringify(type));
        }
    });

    it("refuses a definitionSchema that is not the type's", () => {
        for (const definitionSchema of ["semantic-differential/v2", "rankable-list/v1", undefined]) {
            const result = registry.validateItemDefinition({ ...sdItem(), definitionSchema });
            assert.deepEqual(result.shapeErrors, [{
                code:     SHAPE_ERROR_CODES.DEFINITION_SCHEMA_MISMATCH,
                path:     "definitionSchema",
                expected: "semantic-differential/v1",
            }]);
            assert.deepEqual(result.completenessErrors, []);
            assert.equal(result.available, true);
        }
    });

    it("refuses an item without a definition", () => {
        const item = sdItem();
        delete item.definition;
        const { shapeErrors } = registry.validateItemDefinition(item);
        assert.deepEqual(codesAndPaths(shapeErrors), [
            { code: SHAPE_ERROR_CODES.SCHEMA_VIOLATION, path: "definition" },
        ]);
        assert.equal(shapeErrors[0].keyword, "required");
    });

    it("reports each wrong value of a semantic differential at its path", () => {
        const item = sdItem({ points: "7", just_required: "yes", min_just_length: -1 });
        delete item.definition.l_pole;
        const result = registry.validateItemDefinition(item);
        const byPath = Object.fromEntries(result.shapeErrors.map(error => [error.path, error]));
        assert.deepEqual(Object.keys(byPath).sort(), [
            "definition.just_required",
            "definition.l_pole",
            "definition.min_just_length",
            "definition.points",
        ]);
        assert.equal(byPath["definition.l_pole"].keyword, "required");
        assert.equal(byPath["definition.points"].keyword, "type");
        assert.equal(byPath["definition.just_required"].keyword, "type");
        assert.equal(byPath["definition.min_just_length"].keyword, "minimum");
        for (const error of result.shapeErrors) {
            assert.equal(error.code, SHAPE_ERROR_CODES.SCHEMA_VIOLATION);
            assert.equal(typeof error.message, "string");
        }
        // Completeness is not computed for a malformed definition.
        assert.deepEqual(result.completenessErrors, []);
        assert.equal(result.available, true);
    });

    it("reports an unknown property once, and a known invalid one only as invalid", () => {
        const { shapeErrors } = registry.validateItemDefinition(sdItem({
            values: 7,
            points: 1.5,
        }));
        const reported = shapeErrors
            .map(({ path: errorPath, keyword }) => `${errorPath} ${keyword}`)
            .sort();
        assert.deepEqual(reported, [
            "definition.points type",
            "definition.values additionalProperties",
        ]);
    });

    it("refuses a definition that is not an object", () => {
        for (const definition of [null, [], "text"]) {
            const { shapeErrors } = registry.validateItemDefinition({ ...sdItem(), definition });
            assert.deepEqual(codesAndPaths(shapeErrors), [
                { code: SHAPE_ERROR_CODES.SCHEMA_VIOLATION, path: "definition" },
            ], JSON.stringify(definition));
        }
    });

    it("reports wrong rankable list elements at their index", () => {
        const result = registry.validateItemDefinition(rlItem([
            element(KEY_A),
            { ...element(KEY_B), name: 3, extra: true },
        ]));
        assert.ok(result.shapeErrors.some(error => (
            error.path === "definition.elements.1.name" && error.keyword === "type"
        )), JSON.stringify(result.shapeErrors));
        assert.ok(result.shapeErrors.some(error => (
            error.path === "definition.elements.1.extra" && error.keyword === "additionalProperties"
        )), JSON.stringify(result.shapeErrors));
        assert.deepEqual(result.completenessErrors, []);
        assert.equal(result.available, false);
    });

    it("reports an unknown property of a nested object only at that property", () => {
        const { shapeErrors } = registry.validateItemDefinition(rlItem([
            element(KEY_A),
            { ...element(KEY_B), wc: 5, type: "order" },
        ]));
        assert.deepEqual(shapeErrors.map(({ path: errorPath, keyword }) => `${errorPath} ${keyword}`), [
            "definition.elements.1.wc additionalProperties",
            "definition.elements.1.type additionalProperties",
        ]);
    });

    it("accepts empty texts in shape: they are completeness errors", () => {
        const result = registry.validateItemDefinition(sdItem({ q_text: "", l_pole: "", r_pole: "" }));
        assert.deepEqual(result.shapeErrors, []);
        assert.equal(result.completenessErrors.length, 3);
    });
});

describe("semantic differential completeness (#1323)", () => {
    function completeness(definition) {
        const result = registry.validateItemDefinition(sdItem(definition));
        assert.deepEqual(result.shapeErrors, []);
        return result.completenessErrors;
    }

    it("requires the question and both poles, ignoring whitespace", () => {
        assert.deepEqual(completeness({ q_text: "  ", l_pole: "", r_pole: "\n\t" }), [
            { code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: "definition.q_text" },
            { code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: "definition.l_pole" },
            { code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: "definition.r_pole" },
        ]);
    });

    it("requires at least two scale points", () => {
        for (const points of [0, 1]) {
            assert.deepEqual(completeness({ points }), [{
                code:    COMPLETENESS_ERROR_CODES.TOO_FEW_POINTS,
                path:    "definition.points",
                minimum: 2,
            }]);
        }
        assert.deepEqual(completeness({ points: 2 }), []);
    });

    it("refuses a minimum justification length without justification", () => {
        assert.deepEqual(completeness({ just_required: false }), [
            {
                code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
                path: "definition.justification_minimum_length_required",
            },
            {
                code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
                path: "definition.min_just_length",
            },
        ]);
        assert.deepEqual(completeness({
            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       3,
        }), [{
            code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
            path: "definition.min_just_length",
        }]);
    });

    it("does not ask for a length of five without justification", () => {
        assert.deepEqual(completeness({ just_required: false, min_just_length: 0 }), [{
            code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
            path: "definition.justification_minimum_length_required",
        }]);
    });

    it("requires a minimum justification length of at least five", () => {
        for (const min_just_length of [0, 4]) {
            assert.deepEqual(completeness({ min_just_length }), [{
                code:    COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_TOO_SHORT,
                path:    "definition.min_just_length",
                minimum: 5,
            }]);
        }
        assert.deepEqual(completeness({ min_just_length: 5 }), []);
    });

    it("ignores the minimum length when no minimum is required", () => {
        assert.deepEqual(completeness({
            just_required:                         false,
            justification_minimum_length_required: false,
            min_just_length:                       0,
        }), []);
        assert.deepEqual(completeness({
            just_required:                         true,
            justification_minimum_length_required: false,
            min_just_length:                       2,
        }), []);
    });

    it("reports every unmet rule together", () => {
        assert.deepEqual(codesAndPaths(completeness({
            q_text:          "",
            points:          1,
            just_required:   false,
            min_just_length: 4,
        })), [
            { code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: "definition.q_text" },
            { code: COMPLETENESS_ERROR_CODES.TOO_FEW_POINTS, path: "definition.points" },
            {
                code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
                path: "definition.justification_minimum_length_required",
            },
            {
                code: COMPLETENESS_ERROR_CODES.MINIMUM_LENGTH_WITHOUT_JUSTIFICATION,
                path: "definition.min_just_length",
            },
        ]);
    });
});

describe("rankable list completeness (#1323)", () => {
    function completeness(elements) {
        const result = registry.validateItemDefinition(rlItem(elements));
        assert.deepEqual(result.shapeErrors, []);
        assert.equal(result.available, false);
        return result.completenessErrors;
    }

    it("requires at least two elements", () => {
        for (const elements of [[], [element(KEY_A)]]) {
            assert.deepEqual(completeness(elements), [{
                code:    COMPLETENESS_ERROR_CODES.TOO_FEW_ELEMENTS,
                path:    "definition.elements",
                minimum: 2,
            }]);
        }
    });

    it("requires every element name, ignoring whitespace", () => {
        assert.deepEqual(completeness([element(KEY_A, " "), element(KEY_B), element(KEY_C, "")]), [
            { code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: "definition.elements.0.name" },
            { code: COMPLETENESS_ERROR_CODES.EMPTY_TEXT, path: "definition.elements.2.name" },
        ]);
    });

    it("justifies an element's order only when the element requires a justification", () => {
        const justifiedOrder = { ...element(KEY_B), just_required: true, justify_order: true };
        const orderWithoutJustification = { ...element(KEY_C), justify_order: true };
        assert.deepEqual(completeness([element(KEY_A), justifiedOrder, orderWithoutJustification]), [{
            code: COMPLETENESS_ERROR_CODES.JUSTIFY_ORDER_WITHOUT_JUSTIFICATION,
            path: "definition.elements.2.justify_order",
        }]);
    });

    it("needs no prompt, and accepts an empty one", () => {
        for (const prompt of [{}, { q_text: "" }, { q_text: "Rank them", q_text_content_type: "text/markdown" }]) {
            const item = rlItem();
            Object.assign(item.definition, prompt);
            assert.deepEqual(registry.validateItemDefinition(item), {
                shapeErrors:        [],
                completenessErrors: [],
                available:          false,
            }, JSON.stringify(prompt));
        }
    });

    it("requires unique element keys, reporting each repetition", () => {
        assert.deepEqual(completeness([
            element(KEY_A),
            element(KEY_B),
            element(KEY_A),
            element(KEY_A),
        ]), [
            { code: COMPLETENESS_ERROR_CODES.DUPLICATE_KEY, path: "definition.elements.2.key" },
            { code: COMPLETENESS_ERROR_CODES.DUPLICATE_KEY, path: "definition.elements.3.key" },
        ]);
    });

    it("requires element keys to be keys when the schema lets other strings through", () => {
        const { rules } = registry.getItemType(RANKABLE_LIST);
        assert.deepEqual(rules({
            elements: [element("p1-r1"), element(KEY_A.toUpperCase()), element(KEY_B)],
        }), [
            { code: COMPLETENESS_ERROR_CODES.INVALID_KEY, path: "definition.elements.0.key" },
            { code: COMPLETENESS_ERROR_CODES.INVALID_KEY, path: "definition.elements.1.key" },
        ]);
    });
});

describe("schema loading (#1323)", () => {
    const temporaryRoots = [];

    after(() => {
        for (const root of temporaryRoots) {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });

    function copyOfSchemaRoot() {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "item-type-schemas-"));
        temporaryRoots.push(root);
        const source = typeof SCHEMA_ROOT === "string" ? SCHEMA_ROOT : fileURLToPath(SCHEMA_ROOT);
        fs.cpSync(source, root, { recursive: true });
        return root;
    }

    it("defaults to canonical-schemas/items at the repository root", () => {
        const expected = new URL("../../../../../canonical-schemas/items/", import.meta.url);
        assert.equal(DEFAULT_ITEM_SCHEMA_ROOT.href, expected.href);
    });

    it("accepts the schema root as a path as well as a URL", () => {
        const root = copyOfSchemaRoot();
        assert.deepEqual(createItemTypeRegistry({ schemaRoot: root }).types, registry.types);
    });

    it("names the type and the file when a definition schema is missing", () => {
        const root = copyOfSchemaRoot();
        fs.rmSync(path.join(root, "rankable-list"), { recursive: true });
        assert.throws(() => createItemTypeRegistry({ schemaRoot: root }), error => {
            assert.ok(error instanceof ItemTypeSchemaError);
            assert.equal(error.code, SCHEMA_LOAD_ERROR_CODES.MISSING);
            assert.equal(error.type, RANKABLE_LIST);
            assert.equal(error.file, path.join(root, "rankable-list", "definition-v1.schema.json"));
            assert.match(error.message, /rankable-list/);
            assert.match(error.message, /definition-v1\.schema\.json/);
            return true;
        });
    });

    it("fails clearly when the schema root does not exist", () => {
        const missingRoot = path.join(os.tmpdir(), "item-type-schemas-that-do-not-exist");
        assert.throws(
            () => createItemTypeRegistry({ schemaRoot: missingRoot }),
            { name: "ItemTypeSchemaError", code: SCHEMA_LOAD_ERROR_CODES.MISSING },
        );
    });

    it("fails clearly when a definition schema is not JSON", () => {
        const root = copyOfSchemaRoot();
        fs.writeFileSync(path.join(root, "semantic-differential", "definition-v1.schema.json"), "{");
        assert.throws(() => createItemTypeRegistry({ schemaRoot: root }), error => {
            assert.ok(error instanceof ItemTypeSchemaError);
            assert.equal(error.code, SCHEMA_LOAD_ERROR_CODES.INVALID);
            assert.equal(error.type, SEMANTIC_DIFFERENTIAL);
            assert.match(error.message, /not valid JSON/);
            return true;
        });
    });

    it("finds a definition schema's file from its id, <type>/v<n>", () => {
        assert.deepEqual(definitionSchemaFile("semantic-differential/v1"), {
            type: SEMANTIC_DIFFERENTIAL,
            file: "semantic-differential/definition-v1.schema.json",
        });
        assert.deepEqual(definitionSchemaFile("rankable-list/v12"), {
            type: RANKABLE_LIST,
            file: "rankable-list/definition-v12.schema.json",
        });
        for (const id of ["semantic-differential", "Semantic-differential/v1", "rankable-list/v0",
            "../rankable-list/v1", "rankable-list/v1/", "rankable--list/v1"]) {
            assert.throws(() => definitionSchemaFile(id), /not a definition schema id/, id);
        }
    });

    it("refuses an entry whose definition schema belongs to another type", () => {
        const sd = registry.getItemType(SEMANTIC_DIFFERENTIAL);
        assert.throws(() => createItemTypeRegistry({
            schemaRoot: SCHEMA_ROOT,
            entries:    [{ ...sd, definitionSchema: "rankable-list/v1" }],
        }), /declares the definition schema of "rankable-list"/);
    });

    it("refuses a type registered twice", () => {
        const sd = registry.getItemType(SEMANTIC_DIFFERENTIAL);
        assert.throws(
            () => createItemTypeRegistry({ schemaRoot: SCHEMA_ROOT, entries: [sd, sd] }),
            /registered twice/,
        );
    });
});

// Epic #1364, decision J (#1397): each entry declares how many items of its
// type a phase may hold, read from the shared limits module.
describe("item type registry: items per phase (#1397)", () => {
    it("reads each type's limit from the shared module, the only place it is written", () => {
        assert.equal(registry.maxItemsPerPhase(SEMANTIC_DIFFERENTIAL), 3);
        assert.equal(registry.maxItemsPerPhase(RANKABLE_LIST), 1);
        for (const type of registry.types) {
            assert.equal(registry.getItemType(type).maxItemsPerPhase, ITEM_LIMITS_PER_PHASE[type], type);
        }
        assert.deepEqual(Object.keys(ITEM_LIMITS_PER_PHASE).sort(), [...registry.types].sort(),
            "every registered type has a limit, and every limit a registered type");
    });

    it("has no limit for a type it does not know", () => {
        for (const type of ["open-question", "ranking", undefined, null, 3]) {
            assert.equal(registry.maxItemsPerPhase(type), null, String(type));
        }
    });

    it("refuses an entry without a limit, or with one that is not a whole number of at least 1", () => {
        const sd = registry.getItemType(SEMANTIC_DIFFERENTIAL);
        for (const maxItemsPerPhase of [undefined, null, 0, -1, 1.5, "3", Infinity]) {
            assert.throws(() => createItemTypeRegistry({
                schemaRoot: SCHEMA_ROOT,
                entries:    [{ ...sd, maxItemsPerPhase }],
            }), /does not declare maxItemsPerPhase/, String(maxItemsPerPhase));
        }
    });

    it("keeps the limit an entry declares", () => {
        const sd = registry.getItemType(SEMANTIC_DIFFERENTIAL);
        const custom = createItemTypeRegistry({
            schemaRoot: SCHEMA_ROOT,
            entries:    [{ ...sd, maxItemsPerPhase: 5 }],
        });
        assert.equal(custom.maxItemsPerPhase(SEMANTIC_DIFFERENTIAL), 5);
    });
});

// The real schemas come with #1322. Until they reach this checkout, or the
// image's test stage copies them, this check is skipped.
describe("the canonical item schemas (#1323)", () => {
    const present = fs.existsSync(fileURLToPath(DEFAULT_ITEM_SCHEMA_ROOT));
    const skip = present ? false : "canonical-schemas/items/ is not in this checkout";

    it("load, and accept complete items of both types", { skip }, () => {
        const canonical = createItemTypeRegistry();
        assert.deepEqual(canonical.types, [SEMANTIC_DIFFERENTIAL, RANKABLE_LIST]);
        assert.deepEqual(canonical.validateItemDefinition(sdItem()), {
            shapeErrors:        [],
            completenessErrors: [],
            available:          true,
        });
        assert.deepEqual(canonical.validateItemDefinition(rlItem()), {
            shapeErrors:        [],
            completenessErrors: [],
            available:          false,
        });
    });
});
