// Machine codes of the errors the item type registry reports (epic #1321,
// decision B). They are stable: the editor, the library and launch map them to
// translated messages, so a code is never renamed. Every error is
// `{ code, path, ...details }`, where `path` names the offending value inside
// the item, as dot-separated segments with array indices as numbers, for
// example `definition.points` or `definition.elements.1.name`. Errors carry no
// localized text; schema violations add the validator's English `message`,
// for logs only.

/** Shape errors: the item cannot be saved. */
export const SHAPE_ERROR_CODES = Object.freeze({
    // The item is not an object.
    INVALID_ITEM:               "invalid-item",
    // `type` names no registered item type.
    UNKNOWN_TYPE:               "unknown-type",
    // `definitionSchema` is not the one the type's entry declares
    // (detail: `expected`).
    DEFINITION_SCHEMA_MISMATCH: "definition-schema-mismatch",
    // The definition does not match the type's definition schema
    // (details: `keyword`, the JSON Schema keyword that failed, and `message`).
    SCHEMA_VIOLATION:           "schema-violation",
});

/** Completeness errors: the item can be saved, but not launched or analysed. */
export const COMPLETENESS_ERROR_CODES = Object.freeze({
    // A text that must be written is empty or only whitespace.
    EMPTY_TEXT:                           "empty-text",
    // A semantic differential scale has fewer points than `minimum`.
    TOO_FEW_POINTS:                       "too-few-points",
    // A minimum justification length is set (the flag, or a min_just_length
    // other than 0) but justification is not required.
    MINIMUM_LENGTH_WITHOUT_JUSTIFICATION: "minimum-length-without-justification",
    // The minimum justification length is below `minimum`.
    MINIMUM_LENGTH_TOO_SHORT:             "minimum-length-too-short",
    // A rankable list has fewer elements than `minimum`.
    TOO_FEW_ELEMENTS:                     "too-few-elements",
    // A rankable list element justifies its order without requiring a
    // justification.
    JUSTIFY_ORDER_WITHOUT_JUSTIFICATION:  "justify-order-without-justification",
    // An element key is not a key (a lowercase UUID v4, see item-keys.js).
    INVALID_KEY:                          "invalid-key",
    // An element key repeats an earlier element's key.
    DUPLICATE_KEY:                        "duplicate-key",
});

/**
 * Response errors (#1366): `validateResponse` refuses a response. Paths name
 * the argument the offending value came in: `itemType`, `responseSchema`,
 * `definition...` or `body...`, for example `body.value`.
 *
 * The first four come from the item instance or the caller, not from the
 * participant: the participant's own mistakes are `schema-violation` and the
 * rule codes after it. Schema violations keep the validator's English
 * `message` for logs only; it is never shown to the participant.
 */
export const RESPONSE_ERROR_CODES = Object.freeze({
    // `itemType` names no registered item type.
    UNKNOWN_TYPE:             "unknown-type",
    // The item type is registered but not available (decision D of #1321).
    UNAVAILABLE_TYPE:         "unavailable-type",
    // `responseSchema` is not the one the type's entry declares
    // (detail: `expected`).
    RESPONSE_SCHEMA_MISMATCH: "response-schema-mismatch",
    // The item instance's definition does not match its definition schema
    // (details: `keyword`, `message`).
    INVALID_DEFINITION:       "invalid-definition",
    // The body does not match the response schema (details: `keyword`,
    // `message`): not an object, a missing or non-integer value, a value
    // below 1, a justification that is not a string, an unknown property.
    SCHEMA_VIOLATION:         "schema-violation",
    // The value is above the scale (details: `minimum`, `maximum`).
    VALUE_OUT_OF_SCALE:       "value-out-of-scale",
    // The definition requires a justification and the body has none, or only
    // whitespace.
    JUSTIFICATION_REQUIRED:   "justification-required",
    // The justification has fewer words than the definition's minimum
    // (detail: `minimum`, in words).
    JUSTIFICATION_TOO_SHORT:  "justification-too-short",
});

/**
 * Runtime errors (#1366): `materializeItem`, `responseStatistics`,
 * `reportColumns` and `reportRow` throw an `ItemTypeRuntimeError` with one of
 * these codes, or with a shape error code (see SHAPE_ERROR_CODES) when the
 * item to materialize does not match its definition schema.
 * `classifyDefinitionChange` (epic #1414) throws one too.
 */
export const RUNTIME_ERROR_CODES = Object.freeze({
    // The type names no registered item type.
    UNKNOWN_TYPE:             "unknown-type",
    // The item type is registered but not available.
    UNAVAILABLE_TYPE:         "unavailable-type",
    // The definition does not match the type's definition schema; for
    // `classifyDefinitionChange`, a definition that is not an object.
    INVALID_DEFINITION:       "invalid-definition",
    // The item's key is not a key (see item-keys.js).
    INVALID_KEY:              "invalid-key",
    // `classifyDefinitionChange`: the type accepts no corrections and the
    // definition changed.
    CORRECTIONS_NOT_ACCEPTED: "corrections-not-accepted",
});

/**
 * Correction errors (epic #1414): `validateCorrectedDefinition` refuses a
 * corrected item with these codes. Paths name the value in the corrected
 * item, as for shape errors; a `before` that is not an item is reported at
 * `before`. A corrected definition that does not match its schema, or is
 * incomplete, is refused with the shape and completeness codes above, at
 * their paths, since a running activity only holds complete items.
 *
 * `classifyDefinitionChange` throws an `ItemTypeRuntimeError` with a runtime
 * code instead (see RUNTIME_ERROR_CODES).
 */
export const CORRECTION_ERROR_CODES = Object.freeze({
    // `before` or the corrected item is not an object, or `before` has no
    // definition.
    INVALID_ITEM:              "invalid-item",
    // The type names no registered item type.
    UNKNOWN_TYPE:              "unknown-type",
    // The item type is registered but not available.
    UNAVAILABLE_TYPE:          "unavailable-type",
    // The item or its correction has another type than the one corrected
    // (detail: `expected`).
    ITEM_TYPE_CHANGED:         "item-type-changed",
    // The correction names another definition schema (detail: `expected`).
    DEFINITION_SCHEMA_CHANGED: "definition-schema-changed",
    // The correction has another key (detail: `expected`).
    ITEM_KEY_CHANGED:          "item-key-changed",
    // The item type declares that it accepts no corrections, and the
    // definition changed.
    CORRECTIONS_NOT_ACCEPTED:  "corrections-not-accepted",
});

/**
 * The item type registry cannot do what was asked with this item or type
 * (#1366). `code` is the first error's code; `errors` lists every error as
 * `{ code, path, ...details }`. A server-side problem: the item comes from a
 * design snapshot that launch validated.
 */
export class ItemTypeRuntimeError extends Error {
    /**
     * @param {string} message
     * @param {Array<{code: string, path: string}>} errors
     */
    constructor(message, errors) {
        super(message);
        this.name = "ItemTypeRuntimeError";
        this.code = errors[0]?.code;
        this.errors = errors;
    }
}

/** The schema files of an item type cannot be loaded. */
export class ItemTypeSchemaError extends Error {
    /**
     * @param {string} message
     * @param {{ code: string, type: string, file: string, cause?: unknown }} details
     */
    constructor(message, { code, type, file, cause }) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = "ItemTypeSchemaError";
        this.code = code;
        this.type = type;
        this.file = file;
    }
}

export const SCHEMA_LOAD_ERROR_CODES = Object.freeze({
    MISSING: "item-type-schema-missing",
    INVALID: "item-type-schema-invalid",
});
