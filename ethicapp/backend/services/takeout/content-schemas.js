import fs from "fs";
import { Validator } from "@cfworker/json-schema";

/**
 * The canonical schema the case builder applies at runtime (#1300):
 * `case-document-representation-v1.schema.json`, which the package copy of a
 * case's representation must satisfy, read from `canonical-schemas/` at the
 * repository root, the same path the ethicapp image copies it to
 * (`/canonical-schemas`, see ethicapp/Dockerfile). Design documents are
 * checked with the design validation of helpers/design-validation.js
 * (content-designs.js, #1332), and the package's own documents in
 * takeout-schemas.js.
 */

export const REPRESENTATION_SCHEMA_FILE = "case-document-representation-v1.schema.json";

function schemaUrl(fileName) {
    return new URL(`../../../../canonical-schemas/${fileName}`, import.meta.url);
}

const validators = new Map();

function validatorFor(fileName) {
    if (!validators.has(fileName)) {
        const schema = JSON.parse(fs.readFileSync(schemaUrl(fileName), "utf8"));
        validators.set(fileName, new Validator(schema, "2020-12", false));
    }
    return validators.get(fileName);
}

// Errors that only say a nested schema failed; the errors that follow them
// say why. A oneOf that more than one subschema matches has no nested error,
// so it stays.
const WRAPPER_ERROR_PATTERN = new RegExp([
    "^A subschema had errors\\.$",
    "^Instance does not match any subschemas\\.$",
    "^Instance does not match every subschema\\.$",
    "^Instance does not match exactly one subschema \\(0 matches\\)\\.$",
    "^Instance does not match \"(?:then|else)\" schema\\.$",
    "does not match schema\\.$",
    "but does not match (?:associated|dependant) schema\\.$",
    "^Items did not match schema\\.$",
].join("|"), "u");

/**
 * The leaf errors of a @cfworker/json-schema result, in the output unit
 * shape (`instanceLocation`, `keyword`, `keywordLocation`, `error`), without
 * the wrappers that `$ref`, `oneOf`, `allOf`, `if` and `properties` add.
 * When every error is a wrapper, all of them are kept, so an invalid result
 * always has errors. The assembly logs their locations when a document does
 * not validate.
 * @param {Array<object>} errors
 * @returns {Array<object>}
 */
export function leafErrors(errors) {
    const units = errors.map(({ instanceLocation, keyword, keywordLocation, error }) => ({
        instanceLocation,
        keyword,
        keywordLocation,
        error,
    }));
    const leaves = units.filter(unit => !WRAPPER_ERROR_PATTERN.test(unit.error));
    return leaves.length > 0 ? leaves : units;
}

/**
 * Validates a case representation against
 * case-document-representation-v1.schema.json.
 * @returns {{ valid: boolean, errors: Array<object> }}
 */
export function validateRepresentation(document) {
    const result = validatorFor(REPRESENTATION_SCHEMA_FILE).validate(document);
    return { valid: result.valid, errors: result.valid ? [] : leafErrors(result.errors) };
}
