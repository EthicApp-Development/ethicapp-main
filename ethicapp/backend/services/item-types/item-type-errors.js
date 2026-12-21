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
