import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { Validator } from "@cfworker/json-schema";

// Helpers shared by the design v2 and item schema suites (epic #1321).

export function readJson(url) {
    return JSON.parse(readFileSync(url, "utf8"));
}

export function compile(schema) {
    return new Validator(schema, "2020-12", false);
}

/** The JSON documents of a directory, sorted by file name. */
export function readExamples(directoryUrl) {
    return readdirSync(directoryUrl)
        .filter(file => file.endsWith(".json"))
        .sort()
        .map(file => ({ file, document: readJson(new URL(file, directoryUrl)) }));
}

const WRAPPER_ERROR = /subschema|does not match schema|Items did not match|False boolean schema/u;
const ADDITIONAL_PROPERTY = /^Property "(?<property>[^"]+)" does not match additional properties schema\.$/u;

// Leaf errors only. Wrappers repeat them without detail, and with closed
// objects @cfworker/json-schema reports a declared property whose value fails
// once more, as an additional property followed by "False boolean schema.".
// An additionalProperties error is kept only when no other error lies inside
// the property, that is, when the property is really unknown.
export function leafErrors(result) {
    const errors = result.errors.filter(error => !WRAPPER_ERROR.test(error.error));
    return errors.filter(error => {
        const match = error.keyword === "additionalProperties" && ADDITIONAL_PROPERTY.exec(error.error);
        if (!match) {
            return true;
        }
        const location = `${error.instanceLocation}/${match.groups.property}`;
        return !errors.some(other => other !== error
            && (other.instanceLocation === location || other.instanceLocation.startsWith(`${location}/`)));
    });
}

export function describeErrors(result) {
    return leafErrors(result)
        .map(error => `${error.instanceLocation} ${error.keyword}: ${error.error}`)
        .join("\n");
}

export function assertValid(validator, document, label) {
    const result = validator.validate(document);
    assert.equal(result.valid, true, `${label} should be valid:\n${describeErrors(result)}`);
}

/**
 * Asserts that the document is invalid and, when expected is given, that one
 * of its leaf errors is at expected.instanceLocation with expected.keyword.
 */
export function assertInvalid(validator, document, label, expected) {
    const result = validator.validate(document);
    assert.equal(result.valid, false, `${label} should be invalid`);
    if (expected) {
        const found = leafErrors(result).some(error =>
            error.instanceLocation === expected.instanceLocation && error.keyword === expected.keyword);
        assert.ok(found,
            `${label} should fail with ${expected.keyword} at ${expected.instanceLocation}, got:\n${describeErrors(result)}`);
    }
}

/** Every subschema that declares properties, with its JSON pointer. */
export function* objectSubschemas(schema, pointer = "#") {
    if (schema === null || typeof schema !== "object") {
        return;
    }
    if (Array.isArray(schema)) {
        for (const [index, entry] of schema.entries()) {
            yield* objectSubschemas(entry, `${pointer}/${index}`);
        }
        return;
    }
    if (schema.properties) {
        yield { pointer, subschema: schema };
    }
    for (const [key, value] of Object.entries(schema)) {
        if (key !== "enum" && key !== "const") {
            yield* objectSubschemas(value, `${pointer}/${key}`);
        }
    }
}

/** The text content type enum of ethicapp-v1.schema.json, which v2 keeps. */
export function v1TextContentTypes() {
    const v1 = readJson(new URL("../../ethicapp-v1.schema.json", import.meta.url));
    return v1.$defs.textContentType.enum;
}
