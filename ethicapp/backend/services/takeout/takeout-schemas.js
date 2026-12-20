import fs from "fs";
import { Validator } from "@cfworker/json-schema";

import {
    leafErrors,
    validateDesignDocument,
    validateRepresentation,
} from "./content-schemas.js";

/**
 * The schemas the package assembly (#1302) validates every JSON entry
 * against before writing it: the takeout package schemas of
 * `canonical-schemas/takeout/` and the case representation schema. They are
 * read at `../../../../canonical-schemas`, the same path relative to this
 * folder in the repository and in the ethicapp image (`/canonical-schemas`,
 * see ethicapp/Dockerfile).
 *
 * Design documents are not validated here: they are exported even when they
 * do not validate, with their result in the manifest's `designValidations`
 * (#1296, review decision 2; content-designs.js).
 */

export const TAKEOUT_SCHEMA_FILES = Object.freeze({
    manifest:          "takeout/takeout-manifest-v1.schema.json",
    case_envelope:     "takeout/takeout-case-envelope-v1.schema.json",
    design_envelope:   "takeout/takeout-design-envelope-v1.schema.json",
    activity_document: "takeout/ethicapp-activity-export-v1.schema.json",
});

export function takeoutSchemaUrl(relativePath) {
    return new URL(`../../../../canonical-schemas/${relativePath}`, import.meta.url);
}

const validators = new Map();

function validatorFor(relativePath) {
    if (!validators.has(relativePath)) {
        const schema = JSON.parse(fs.readFileSync(takeoutSchemaUrl(relativePath), "utf8"));
        validators.set(relativePath, new Validator(schema, "2020-12", false));
    }
    return validators.get(relativePath);
}

function validateWith(relativePath, document) {
    const result = validatorFor(relativePath).validate(document);
    return { valid: result.valid, errors: result.valid ? [] : leafErrors(result.errors) };
}

/** Validates a manifest against takeout-manifest-v1.schema.json. */
export function validateManifest(document) {
    return validateWith(TAKEOUT_SCHEMA_FILES.manifest, document);
}

/**
 * Validates a JSON entry of the package by its kind. Design documents are
 * not checked here (see above): their result is `{ valid: true }`.
 * @param {string} kind - The entry's manifest kind.
 * @param {unknown} document
 * @returns {{ valid: boolean, errors: Array<object> }}
 */
export function validateEntryDocument(kind, document) {
    if (kind === "case_representation") {
        return validateRepresentation(document);
    }
    if (kind === "design_document") {
        return { valid: true, errors: [] };
    }
    const schemaFile = TAKEOUT_SCHEMA_FILES[kind];
    if (!schemaFile) {
        return {
            valid:  false,
            errors: [{
                instanceLocation: "#",
                keywordLocation:  "#",
                error:            `Unknown JSON entry kind ${kind}.`,
            }],
        };
    }
    return validateWith(schemaFile, document);
}

/**
 * Reads and compiles every schema the assembly and the builders apply, for
 * checks of an installation or an image.
 * @throws when a schema cannot be read or parsed.
 */
export function loadTakeoutSchemas() {
    for (const relativePath of Object.values(TAKEOUT_SCHEMA_FILES)) {
        validatorFor(relativePath);
    }
    validateRepresentation({});
    validateDesignDocument({});
}
