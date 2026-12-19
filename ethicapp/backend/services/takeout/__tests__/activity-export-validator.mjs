// The activity document schema of a takeout package, for the tests of the
// activity builder (#1301). It is read at the same path relative to the
// tests as in the repository; the ethicapp image's test stage copies
// canonical-schemas/takeout there.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { Validator } from "@cfworker/json-schema";

const SCHEMA_URL = new URL(
    "../../../../../canonical-schemas/takeout/ethicapp-activity-export-v1.schema.json",
    import.meta.url
);

const validator = new Validator(JSON.parse(readFileSync(SCHEMA_URL, "utf8")), "2020-12", false);

// Leaf errors only: oneOf/allOf wrappers repeat them without detail.
function describeErrors(result) {
    return result.errors
        .filter(error => !/subschema|does not match schema|Items did not match/u.test(error.error))
        .map(error => `${error.instanceLocation}: ${error.error}`)
        .join("\n");
}

export function assertValidActivityDocument(document, label = "activity document") {
    const result = validator.validate(document);
    assert.equal(result.valid, true, `${label} should be valid:\n${describeErrors(result)}`);
}
