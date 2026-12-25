import fs from "fs";
import { Validator } from "@cfworker/json-schema";

import { leafErrors, validateRepresentation } from "./content-schemas.js";

/**
 * The schemas the package assembly (#1302) validates every JSON entry
 * against before writing it: the takeout package schemas of
 * `canonical-schemas/takeout/` (`ethicapp-takeout/v2`, #1332), the case
 * representation schema, the design v2 schema and the schema of the
 * activity documents. They are read at `../../../../canonical-schemas`, the
 * same path relative to this folder in the repository and in the ethicapp
 * image (`/canonical-schemas`, see ethicapp/Dockerfile).
 *
 * A design document reaches the assembly only once the design builder has
 * found it to have the v2 shape (content-designs.js); one that does not is
 * left out of the package and listed in the manifest. The assembly checks it
 * against the design v2 schema all the same, as it checks every document it
 * writes.
 */

/**
 * The schema of the activity documents of ethicapp-activity-export/v2, the
 * generic item model's (#1379, epic #1364).
 */
export const ACTIVITY_EXPORT_V2_SCHEMA_FILE = "takeout/ethicapp-activity-export-v2.schema.json";

export const TAKEOUT_SCHEMA_FILES = Object.freeze({
    manifest:        "takeout/takeout-manifest-v2.schema.json",
    case_envelope:   "takeout/takeout-case-envelope-v1.schema.json",
    design_envelope: "takeout/takeout-design-envelope-v2.schema.json",
    design_document: "design/ethicapp-design-v2.schema.json",
});

/**
 * The schemas of the ethicapp-takeout/v1 documents that v2 replaced (#1296):
 * the export no longer writes them, and the takeout import (#1462) reads
 * them. The case envelope is the same in both formats.
 */
export const TAKEOUT_V1_SCHEMA_FILES = Object.freeze({
    manifest:        "takeout/takeout-manifest-v1.schema.json",
    design_envelope: "takeout/takeout-design-envelope-v1.schema.json",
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

/**
 * Validates a document against a schema under canonical-schemas/, such as one
 * of TAKEOUT_V1_SCHEMA_FILES.
 * @param {string} relativePath
 * @param {unknown} document
 * @returns {{ valid: boolean, errors: Array<object> }}
 */
export function validateWithSchemaFile(relativePath, document) {
    const result = validatorFor(relativePath).validate(document);
    return { valid: result.valid, errors: result.valid ? [] : leafErrors(result.errors) };
}

/** Validates a manifest against takeout-manifest-v2.schema.json. */
export function validateManifest(document) {
    return validateWithSchemaFile(TAKEOUT_SCHEMA_FILES.manifest, document);
}

/**
 * Validates a JSON entry of the package by its kind.
 * @param {string} kind - The entry's manifest kind.
 * @param {unknown} document
 * @param {Object} [options]
 * @param {string} [options.activitySchemaFile] - The schema of an activity
 *     document, under canonical-schemas/: the activity exporter's
 *     (activity-exporter.js), by default ethicapp-activity-export/v2's.
 * @returns {{ valid: boolean, errors: Array<object> }}
 */
export function validateEntryDocument(kind, document, {
    activitySchemaFile = ACTIVITY_EXPORT_V2_SCHEMA_FILE,
} = {}) {
    if (kind === "case_representation") {
        return validateRepresentation(document);
    }
    const schemaFile = kind === "activity_document"
        ? activitySchemaFile
        : TAKEOUT_SCHEMA_FILES[kind];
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
    return validateWithSchemaFile(schemaFile, document);
}

/**
 * Reads and compiles every schema the assembly and the builders apply, for
 * checks of an installation or an image.
 * @param {Object} [options]
 * @param {string[]} [options.activitySchemaFiles] - The schemas of activity
 *     documents, as for validateEntryDocument; by default
 *     ethicapp-activity-export/v2's.
 * @throws when a schema cannot be read or parsed.
 */
export function loadTakeoutSchemas({
    activitySchemaFiles = [ACTIVITY_EXPORT_V2_SCHEMA_FILE],
} = {}) {
    for (const relativePath of [...Object.values(TAKEOUT_SCHEMA_FILES), ...activitySchemaFiles]) {
        validatorFor(relativePath);
    }
    validateRepresentation({});
}
