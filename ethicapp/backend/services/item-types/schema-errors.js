import { SHAPE_ERROR_CODES } from "./item-type-errors.js";

// Errors that only say a nested schema failed; the errors that follow them
// say why (the same wrappers services/takeout/content-schemas.js drops).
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

const REQUIRED_PROPERTY_PATTERN = /required property "(.*)"\.$/u;
const ADDITIONAL_PROPERTY_PATTERN =
    /^Property "(.*)" does not match additional properties schema\.$/u;

// Instance locations are URI fragments of JSON pointers, encoded segment by
// segment as @cfworker/json-schema does (`encodeURI` of the escaped token).
function encodeSegment(name) {
    return encodeURI(name.replace(/~/gu, "~0").replace(/\//gu, "~1"));
}

function pointerSegments(instanceLocation) {
    return instanceLocation
        .replace(/^#/u, "")
        .split("/")
        .slice(1)
        .map(segment => decodeURI(segment).replace(/~1/gu, "/").replace(/~0/gu, "~"));
}

function joinPath(basePath, segments) {
    return [basePath, ...segments].filter(segment => segment !== "").join(".");
}

/**
 * Maps the errors of a @cfworker/json-schema result to shape errors
 * (`schema-violation`, see item-type-errors.js), one per failing value:
 *
 * - wrapper errors (`$ref`, `properties`, `items`, `oneOf` and the like) are
 *   dropped, since the errors below them say why;
 * - a missing required property is reported at the property's path;
 * - an unknown property (`additionalProperties: false`) is reported once, at
 *   the property's path, with keyword `additionalProperties`. With every
 *   error collected, the validator also reports a declared property whose
 *   value is invalid as additional; that duplicate is dropped.
 *
 * @param {Array<{instanceLocation: string, keyword: string, error: string}>} errors
 * @param {string} basePath the path of the validated value inside the item
 * @returns {Array<{code: string, path: string, keyword: string, message: string}>}
 */
export function shapeErrorsFromSchemaErrors(errors, basePath) {
    const leaves = errors.filter(({ error }) => !WRAPPER_ERROR_PATTERN.test(error));

    const additionalLocations = new Set();
    for (const { keyword, instanceLocation, error } of leaves) {
        const match = keyword === "additionalProperties" && ADDITIONAL_PROPERTY_PATTERN.exec(error);
        if (match) {
            additionalLocations.add(`${instanceLocation}/${encodeSegment(match[1])}`);
        }
    }
    // A property reported as additional is a declared one whose value fails
    // when any other error lies inside it, at any depth: a failing keyword on
    // the value itself, or any error below it, including an unknown property
    // of a nested object.
    const failsInside = location => leaves.some(other => (
        other.instanceLocation.startsWith(`${location}/`)
        || (other.instanceLocation === location
            && other.keyword !== "false"
            && other.keyword !== "additionalProperties")
    ));

    const shapeErrors = [];
    const seen = new Set();
    for (const { keyword, instanceLocation, error } of leaves) {
        let segments = pointerSegments(instanceLocation);
        let reportedKeyword = keyword;
        if (keyword === "additionalProperties") {
            continue; // reported at the property, by its `false` error
        }
        if (keyword === "false" && additionalLocations.has(instanceLocation)) {
            if (failsInside(instanceLocation)) {
                continue; // a declared property with an invalid value
            }
            reportedKeyword = "additionalProperties";
        }
        if (keyword === "required") {
            const match = REQUIRED_PROPERTY_PATTERN.exec(error);
            if (match) {
                segments = [...segments, match[1]];
            }
        }
        const path = joinPath(basePath, segments);
        const id = `${path}\u0000${reportedKeyword}`;
        if (seen.has(id)) {
            continue;
        }
        seen.add(id);
        shapeErrors.push({
            code:    SHAPE_ERROR_CODES.SCHEMA_VIOLATION,
            path,
            keyword: reportedKeyword,
            message: error,
        });
    }
    return shapeErrors;
}
