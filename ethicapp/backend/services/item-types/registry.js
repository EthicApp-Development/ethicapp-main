import { isKey } from "../../../common/modules/item-keys.js";
import {
    ItemTypeRuntimeError,
    RESPONSE_ERROR_CODES,
    RUNTIME_ERROR_CODES,
    SHAPE_ERROR_CODES,
} from "./item-type-errors.js";
import {
    DEFAULT_ITEM_SCHEMA_ROOT,
    createSchemaValidator,
    definitionSchemaFile,
    readItemSchema,
    responseSchemaFile,
} from "./item-type-schemas.js";
import { rankableListEntry } from "./rankable-list.js";
import { shapeErrorsFromSchemaErrors } from "./schema-errors.js";
import { semanticDifferentialEntry } from "./semantic-differential.js";

/**
 * The item type registry (epic #1321): for each item type, the schema its
 * definitions follow, the rules that make a definition complete, and whether
 * the editor and launch accept it. The generic model epic (#1364) adds
 * materialization, response validation, statistics and reports to the same
 * entries.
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
 * Every entry declares `maxItemsPerPhase`, the most items of its type one
 * phase may hold (epic #1364, decision J), read from
 * common/modules/item-type-limits.js, where the editor reads it too. The
 * registry refuses an entry without one, as it refuses an available entry
 * without its runtime. The design-level completeness rules report a phase
 * over a limit (helpers/design-completeness-rules.js).
 *
 * Errors are `{ code, path, ...details }`; see item-type-errors.js.
 *
 * The runtime (#1366) works on item instances, which phase start
 * materializes from the activity's design snapshot, and on their responses:
 *
 * - `materializeItem(item)`: the type, schema and a copy of the definition
 *   of a snapshot item, validated; it throws for an unavailable type;
 * - `validateResponse(...)`: the response schema first, then the type's
 *   rules against the definition (roadmap #1294);
 * - `responseStatistics(...)`, `itemText(...)`, `reportColumns(itemType)`
 *   and `reportRow(...)`: what the teacher's statistics and the responses
 *   report show for an item; `itemText` is the item's text as plain text,
 *   which the report's common columns hold (#1375).
 *
 * Only available types have a runtime: an entry marked available must
 * declare a response schema and every runtime function, and the runtime
 * refuses an unavailable type, such as the rankable list, as
 * `unavailable-type`.
 */

/** The item types, in the order the registry lists them. */
export const ITEM_TYPE_ENTRIES = Object.freeze([semanticDifferentialEntry, rankableListEntry]);

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

// What an available entry must declare besides its definition schema and
// rules (#1366).
const RUNTIME_FUNCTIONS = [
    "responseRules", "normalizeResponse", "statistics", "itemText", "reportRow",
];

function checkRuntime(entry) {
    if (!entry.available) {
        return;
    }
    const missing = [
        ...(typeof entry.responseSchema === "string" ? [] : ["responseSchema"]),
        ...RUNTIME_FUNCTIONS.filter(name => typeof entry[name] !== "function"),
        ...(Array.isArray(entry.reportColumns) ? [] : ["reportColumns"]),
    ];
    if (missing.length > 0) {
        throw new Error(
            `Item type "${entry.type}" is available but does not declare ${missing.join(", ")}.`,
        );
    }
}

function checkLimitPerPhase(entry) {
    if (!Number.isInteger(entry.maxItemsPerPhase) || entry.maxItemsPerPhase < 1) {
        throw new Error(
            `Item type "${entry.type}" does not declare maxItemsPerPhase, `
                + "a whole number of at least 1.",
        );
    }
}

function loadResponseSchema(entry, schemaRoot) {
    if (typeof entry.responseSchema !== "string") {
        return { responseSchemaDocument: null, responseValidator: null };
    }
    const { type, file } = responseSchemaFile(entry.responseSchema);
    if (type !== entry.type) {
        throw new Error(
            `Item type "${entry.type}" declares the response schema of "${type}".`,
        );
    }
    const responseSchemaDocument = readItemSchema(schemaRoot, file, entry.type, "response");
    return {
        responseSchemaDocument,
        responseValidator: createSchemaValidator(responseSchemaDocument),
    };
}

function loadEntry(entry, schemaRoot) {
    const { type, file } = definitionSchemaFile(entry.definitionSchema);
    if (type !== entry.type) {
        throw new Error(
            `Item type "${entry.type}" declares the definition schema of "${type}".`,
        );
    }
    checkLimitPerPhase(entry);
    checkRuntime(entry);
    const schema = readItemSchema(schemaRoot, file, entry.type);
    const validator = createSchemaValidator(schema);
    const { responseSchemaDocument, responseValidator } = loadResponseSchema(entry, schemaRoot);
    const reportColumns = entry.reportColumns ? Object.freeze([...entry.reportColumns]) : undefined;
    return {
        entry: Object.freeze({
            type:              entry.type,
            definitionSchema:  entry.definitionSchema,
            schema,
            rules:             entry.rules,
            maxItemsPerPhase:  entry.maxItemsPerPhase,
            available:         entry.available,
            responseSchema:    entry.responseSchema ?? null,
            responseSchemaDocument,
            responseRules:     entry.responseRules,
            normalizeResponse: entry.normalizeResponse,
            statistics:        entry.statistics,
            itemText:          entry.itemText,
            reportColumns,
            reportRow:         entry.reportRow,
        }),
        validator,
        responseValidator,
    };
}

// A missing value (`undefined`), which the validator cannot take, fails as a
// missing required value; anything else goes to the validator.
function validateValue(validator, value) {
    if (value === undefined) {
        return {
            valid:  false,
            errors: [{
                instanceLocation: "#",
                keyword:          "required",
                error:            "The value is missing.",
            }],
        };
    }
    return validator.validate(value);
}

// Shape errors with another code, for the definition of an item instance.
function asInvalidDefinition(shapeErrors) {
    return shapeErrors.map(error => ({ ...error, code: RESPONSE_ERROR_CODES.INVALID_DEFINITION }));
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
     * maxItemsPerPhase, available, responseSchema, responseSchemaDocument, ... }` with the
     * runtime functions of an available type, or null when the type is not
     * registered.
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
     * The most items of this type one phase may hold, or null when the type
     * is not registered.
     * @param {unknown} type
     * @returns {number|null}
     */
    function maxItemsPerPhase(type) {
        return getItemType(type)?.maxItemsPerPhase ?? null;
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

    // The definition errors of an item instance's definition, as
    // `invalid-definition`, or none.
    function definitionErrors(validator, definition) {
        const validation = validateValue(validator, definition);
        return validation.valid
            ? []
            : asInvalidDefinition(shapeErrorsFromSchemaErrors(validation.errors, "definition"));
    }

    /**
     * The loaded entry of an available type with a valid definition, for the
     * statistics and report functions.
     * @throws {ItemTypeRuntimeError} `unknown-type`, `unavailable-type` or
     *   `invalid-definition`
     */
    function runtimeOf(itemType, definition, operation) {
        const found = typeof itemType === "string" ? loaded.get(itemType) : undefined;
        if (!found) {
            throw new ItemTypeRuntimeError(
                `${operation}: "${itemType}" is not a registered item type.`,
                [{ code: RUNTIME_ERROR_CODES.UNKNOWN_TYPE, path: "itemType" }],
            );
        }
        if (!found.entry.available) {
            throw new ItemTypeRuntimeError(
                `${operation}: item type "${itemType}" is not available.`,
                [{ code: RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE, path: "itemType" }],
            );
        }
        if (definition !== undefined) {
            const errors = definitionErrors(found.validator, definition);
            if (errors.length > 0) {
                throw new ItemTypeRuntimeError(
                    `${operation}: the definition does not match ${found.entry.definitionSchema}.`,
                    errors,
                );
            }
        }
        return found.entry;
    }

    /**
     * An item of a v2 design snapshot, `{ key, type, definitionSchema,
     * definition }`, as the item instance phase start stores: its key, type,
     * definition schema and a copy of its definition, which shares nothing
     * with the snapshot. Completeness is not checked again: launch refused an
     * incomplete design.
     * @param {unknown} item
     * @returns {{ itemKey: string, itemType: string, definitionSchema: string,
     *   definition: object }}
     * @throws {ItemTypeRuntimeError} `invalid-item`, `unknown-type`,
     *   `unavailable-type`, `definition-schema-mismatch`, `schema-violation`
     *   or `invalid-key`
     */
    function materializeItem(item) {
        const refusal = errors => new ItemTypeRuntimeError(
            `Cannot materialize the item: ${
                errors.map(({ code, path }) => `${code} at "${path}"`).join(", ")}.`,
            errors,
        );
        if (!isPlainObject(item)) {
            throw refusal([{ code: SHAPE_ERROR_CODES.INVALID_ITEM, path: "" }]);
        }
        const found = typeof item.type === "string" ? loaded.get(item.type) : undefined;
        if (!found) {
            throw refusal([{ code: SHAPE_ERROR_CODES.UNKNOWN_TYPE, path: "type" }]);
        }
        if (!found.entry.available) {
            throw refusal([{ code: RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE, path: "type" }]);
        }
        const { shapeErrors } = validateItemDefinition(item);
        if (shapeErrors.length > 0) {
            throw refusal(shapeErrors);
        }
        if (!isKey(item.key)) {
            throw refusal([{ code: RUNTIME_ERROR_CODES.INVALID_KEY, path: "key" }]);
        }
        return {
            itemKey:          item.key,
            itemType:         item.type,
            definitionSchema: item.definitionSchema,
            definition:       structuredClone(item.definition),
        };
    }

    /**
     * Validates a participant's response to an item instance: the instance's
     * type must be available and its definition valid, `responseSchema`, when
     * given, must be the type's, the body must match the response schema, and
     * then it must meet the type's rules against the definition. Rules run
     * only on a body that matches the schema.
     *
     * When the response is valid, `response` is the body to store (a semantic
     * differential's justification trimmed, or left out when empty) and
     * `responseSchema` the schema id to store with it.
     *
     * @param {object} request
     * @param {string} request.itemType the item instance's type
     * @param {object} request.definition the item instance's definition
     * @param {string} [request.responseSchema] the schema the body claims;
     *   the type's when omitted
     * @param {unknown} request.body the response body
     * @returns {{ ok: boolean, errors: Array<{code: string, path: string}>,
     *   responseSchema: string|null, response: object|null }}
     */
    function validateResponse({ itemType, definition, responseSchema, body } = {}) {
        const refused = (errors, schema = null) => ({
            ok:             false,
            errors,
            responseSchema: schema,
            response:       null,
        });

        const found = typeof itemType === "string" ? loaded.get(itemType) : undefined;
        if (!found) {
            return refused([{ code: RESPONSE_ERROR_CODES.UNKNOWN_TYPE, path: "itemType" }]);
        }
        const { entry, validator, responseValidator } = found;
        if (!entry.available) {
            return refused([{ code: RESPONSE_ERROR_CODES.UNAVAILABLE_TYPE, path: "itemType" }]);
        }
        if (responseSchema !== undefined && responseSchema !== entry.responseSchema) {
            return refused([{
                code:     RESPONSE_ERROR_CODES.RESPONSE_SCHEMA_MISMATCH,
                path:     "responseSchema",
                expected: entry.responseSchema,
            }], entry.responseSchema);
        }
        const invalidDefinition = definitionErrors(validator, definition);
        if (invalidDefinition.length > 0) {
            return refused(invalidDefinition, entry.responseSchema);
        }
        const validation = validateValue(responseValidator, body);
        if (!validation.valid) {
            return refused(
                shapeErrorsFromSchemaErrors(validation.errors, "body"),
                entry.responseSchema,
            );
        }
        const errors = entry.responseRules(definition, body);
        if (errors.length > 0) {
            return refused(errors, entry.responseSchema);
        }
        return {
            ok:             true,
            errors:         [],
            responseSchema: entry.responseSchema,
            response:       entry.normalizeResponse(body),
        };
    }

    /**
     * The statistics of the responses to one item instance; what they hold
     * depends on the type (for a semantic differential, see
     * `semanticDifferentialStatistics`). Pass each participant's current
     * response body once.
     * @param {object} request
     * @param {string} request.itemType
     * @param {object} request.definition
     * @param {Array<object>} request.responses response bodies
     * @throws {ItemTypeRuntimeError} for an unknown or unavailable type, or an
     *   invalid definition
     */
    function responseStatistics({ itemType, definition, responses } = {}) {
        return runtimeOf(itemType, definition, "responseStatistics")
            .statistics(definition, responses ?? []);
    }

    /**
     * The item's text as plain text, as the reports show it (#1375): for a
     * semantic differential, its question with Markdown rendered
     * (`plainTextOf`). The responses report's common columns hold it, so no
     * type repeats it in its `reportColumns`.
     * @param {object} request
     * @param {string} request.itemType
     * @param {object} request.definition
     * @returns {string}
     * @throws {ItemTypeRuntimeError} for an unknown or unavailable type, or an
     *   invalid definition
     */
    function itemText({ itemType, definition } = {}) {
        return runtimeOf(itemType, definition, "itemText").itemText(definition);
    }

    /**
     * The columns an item of this type adds to the responses report, in
     * order, after the report's common columns.
     * @param {string} itemType
     * @returns {ReadonlyArray<string>}
     * @throws {ItemTypeRuntimeError} for an unknown or unavailable type
     */
    function reportColumns(itemType) {
        return runtimeOf(itemType, undefined, "reportColumns").reportColumns;
    }

    /**
     * One response's values of `reportColumns(itemType)`, keyed by column.
     * @param {object} request
     * @param {string} request.itemType
     * @param {object} request.definition
     * @param {object} request.body the stored response body
     * @returns {Record<string, unknown>}
     * @throws {ItemTypeRuntimeError} for an unknown or unavailable type, or an
     *   invalid definition
     */
    function reportRow({ itemType, definition, body } = {}) {
        return runtimeOf(itemType, definition, "reportRow").reportRow(definition, body);
    }

    return Object.freeze({
        types: Object.freeze([...loaded.keys()]),
        getItemType,
        isAvailable,
        maxItemsPerPhase,
        validateItemDefinition,
        materializeItem,
        validateResponse,
        responseStatistics,
        itemText,
        reportColumns,
        reportRow,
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

/** See `createItemTypeRegistry().materializeItem`, on the default registry. */
export function materializeItem(item) {
    return getItemTypeRegistry().materializeItem(item);
}

/** See `createItemTypeRegistry().validateResponse`, on the default registry. */
export function validateResponse(request) {
    return getItemTypeRegistry().validateResponse(request);
}

/** See `createItemTypeRegistry().responseStatistics`, on the default registry. */
export function responseStatistics(request) {
    return getItemTypeRegistry().responseStatistics(request);
}

/** See `createItemTypeRegistry().itemText`, on the default registry. */
export function itemText(request) {
    return getItemTypeRegistry().itemText(request);
}

/** See `createItemTypeRegistry().reportColumns`, on the default registry. */
export function reportColumns(itemType) {
    return getItemTypeRegistry().reportColumns(itemType);
}

/** See `createItemTypeRegistry().reportRow`, on the default registry. */
export function reportRow(request) {
    return getItemTypeRegistry().reportRow(request);
}
