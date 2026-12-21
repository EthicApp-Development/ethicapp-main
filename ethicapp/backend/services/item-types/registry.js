import { SHAPE_ERROR_CODES } from "./item-type-errors.js";
import {
    DEFAULT_ITEM_SCHEMA_ROOT,
    createDefinitionValidator,
    definitionSchemaFile,
    readItemSchema,
} from "./item-type-schemas.js";
import { rankableListEntry } from "./rankable-list.js";
import { shapeErrorsFromSchemaErrors } from "./schema-errors.js";
import { semanticDifferentialEntry } from "./semantic-differential.js";

/**
 * The item type registry, first part (epic #1321): for each item type, the
 * schema its definitions follow, the rules that make a definition complete,
 * and whether the editor and launch accept it. The generic model epic (#1294)
 * adds materialization, response validation, statistics and reports to the
 * same entries.
 *
 * Validation has two levels (decision B):
 *
 * - shape errors: the item cannot be saved. An unknown `type`, a
 *   `definitionSchema` other than the type's, or a definition that does not
 *   match the type's schema;
 * - completeness errors: the item is saved, but launch and analyses refuse
 *   it. They come from the type's rules, which run only when the shape is
 *   valid.
 *
 * Availability is reported apart from both: an unavailable type (decision D)
 * is still saved and its completeness still computed, so the library can
 * show converted ranking designs, but the editor and launch check
 * `available` and refuse it. An unknown type is not available.
 *
 * Errors are `{ code, path, ...details }`; see item-type-errors.js.
 */

/** The item types, in the order the registry lists them. */
export const ITEM_TYPE_ENTRIES = Object.freeze([semanticDifferentialEntry, rankableListEntry]);

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function loadEntry(entry, schemaRoot) {
    const { type, file } = definitionSchemaFile(entry.definitionSchema);
    if (type !== entry.type) {
        throw new Error(
            `Item type "${entry.type}" declares the definition schema of "${type}".`,
        );
    }
    const schema = readItemSchema(schemaRoot, file, entry.type);
    const validator = createDefinitionValidator(schema);
    return {
        entry: Object.freeze({
            type:             entry.type,
            definitionSchema: entry.definitionSchema,
            schema,
            rules:            entry.rules,
            available:        entry.available,
        }),
        validator,
    };
}

/**
 * Builds a registry, reading every entry's definition schema once.
 * @param {object} [options]
 * @param {URL|string} [options.schemaRoot] the directory holding the item
 *   schemas, `canonical-schemas/items/` by default; tests point it at fixtures
 * @param {ReadonlyArray<object>} [options.entries] the item types
 * @throws {ItemTypeSchemaError} when a schema file is missing or is not JSON
 */
export function createItemTypeRegistry({
    schemaRoot = DEFAULT_ITEM_SCHEMA_ROOT,
    entries = ITEM_TYPE_ENTRIES,
} = {}) {
    const loaded = new Map();
    for (const entry of entries) {
        if (loaded.has(entry.type)) {
            throw new Error(`Item type "${entry.type}" is registered twice.`);
        }
        loaded.set(entry.type, loadEntry(entry, schemaRoot));
    }

    /**
     * The entry of an item type: `{ type, definitionSchema, schema, rules,
     * available }`, or null when the type is not registered.
     * @param {unknown} type
     */
    function getItemType(type) {
        return (typeof type === "string" && loaded.get(type)?.entry) || null;
    }

    /**
     * Whether the editor and launch accept items of this type.
     * @param {unknown} type
     */
    function isAvailable(type) {
        return getItemType(type)?.available === true;
    }

    /**
     * Validates an item of a v2 design, `{ key, type, definitionSchema,
     * definition }`. The key is not checked here: the design schema checks
     * every key, and the design validation checks that keys are unique.
     * @param {unknown} item
     * @returns {{
     *   shapeErrors: Array<{code: string, path: string}>,
     *   completenessErrors: Array<{code: string, path: string}>,
     *   available: boolean,
     * }}
     */
    function validateItemDefinition(item) {
        const result = (shapeErrors, completenessErrors = [], available = false) => ({
            shapeErrors,
            completenessErrors,
            available,
        });

        if (!isPlainObject(item)) {
            return result([{ code: SHAPE_ERROR_CODES.INVALID_ITEM, path: "" }]);
        }
        const found = typeof item.type === "string" ? loaded.get(item.type) : undefined;
        if (!found) {
            return result([{ code: SHAPE_ERROR_CODES.UNKNOWN_TYPE, path: "type" }]);
        }
        const { entry, validator } = found;
        if (item.definitionSchema !== entry.definitionSchema) {
            return result([{
                code:     SHAPE_ERROR_CODES.DEFINITION_SCHEMA_MISMATCH,
                path:     "definitionSchema",
                expected: entry.definitionSchema,
            }], [], entry.available);
        }
        if (!Object.hasOwn(item, "definition")) {
            return result([{
                code:    SHAPE_ERROR_CODES.SCHEMA_VIOLATION,
                path:    "definition",
                keyword: "required",
                message: "Instance does not have required property \"definition\".",
            }], [], entry.available);
        }
        const validation = validator.validate(item.definition);
        if (!validation.valid) {
            const shapeErrors = shapeErrorsFromSchemaErrors(validation.errors, "definition");
            return result(shapeErrors, [], entry.available);
        }
        return result([], entry.rules(item.definition), entry.available);
    }

    return Object.freeze({
        types: Object.freeze([...loaded.keys()]),
        getItemType,
        isAvailable,
        validateItemDefinition,
    });
}

let defaultRegistry = null;

/**
 * The registry over `canonical-schemas/items/`, built on first use so that
 * importing this module reads no file.
 */
export function getItemTypeRegistry() {
    defaultRegistry ??= createItemTypeRegistry();
    return defaultRegistry;
}

/**
 * Validates an item against the default registry; see
 * `createItemTypeRegistry().validateItemDefinition`.
 */
export function validateItemDefinition(item) {
    return getItemTypeRegistry().validateItemDefinition(item);
}
