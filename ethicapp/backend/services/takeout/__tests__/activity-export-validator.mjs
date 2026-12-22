// The activity document schema of a takeout package,
// ethicapp-activity-export/v2, for the tests of the activity builder
// (#1379). It is read at the same path relative to the tests as in the
// repository; the ethicapp image's test stage copies canonical-schemas/takeout
// there.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { Validator } from "@cfworker/json-schema";

const SCHEMAS_URL = new URL("../../../../../canonical-schemas/takeout/", import.meta.url);

function validatorOf(file) {
    const schema = JSON.parse(readFileSync(new URL(file, SCHEMAS_URL), "utf8"));
    return new Validator(schema, "2020-12", false);
}

const genericValidator = validatorOf("ethicapp-activity-export-v2.schema.json");

// Leaf errors only: oneOf/allOf wrappers repeat them without detail.
function describeErrors(result) {
    return result.errors
        .filter(error => !/subschema|does not match schema|Items did not match/u.test(error.error))
        .map(error => `${error.instanceLocation}: ${error.error}`)
        .join("\n");
}

function assertValidWith(schemaValidator, document, label) {
    const result = schemaValidator.validate(document);
    assert.equal(result.valid, true, `${label} should be valid:\n${describeErrors(result)}`);
}

/** Asserts an `ethicapp-activity-export/v2` document. */
export function assertValidGenericActivityDocument(document, label = "activity document") {
    assertValidWith(genericValidator, document, label);
}
