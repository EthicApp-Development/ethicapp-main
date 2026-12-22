import { buildActivityEntries } from "./activity-entries.js";
import { buildGenericActivityEntries } from "./generic-activity-entries.js";
import {
    ACTIVITY_EXPORT_V1_SCHEMA_FILE,
    ACTIVITY_EXPORT_V2_SCHEMA_FILE,
} from "./takeout-schemas.js";

/**
 * The activity part of a takeout package (#1332, epic #1321), behind an
 * interface. The package builder uses the generic item model's exporter
 * (#1379, epic #1364), which writes `ethicapp-activity-export/v2`; the
 * legacy exporter of `ethicapp-takeout/v1` (#1301, activity-entries.js)
 * writes `ethicapp-activity-export/v1` for every activity. #1380 removes the
 * legacy exporter and the v1 fallback of the generic one.
 *
 * An activity exporter is an object with:
 * - `format`: the `schemaVersion` of the activity documents it writes,
 *   which the manifest records as `activityFormat` unless the build says
 *   otherwise (below). It must be one of that property's values in
 *   takeout-manifest-v2.schema.json;
 * - `schemaFile`: the path, under canonical-schemas/, of the schema of
 *   those documents;
 * - `formats` (optional): every format it may write, each `schemaVersion`
 *   with its schema's path, `format` among them. By default
 *   `{ [format]: schemaFile }`. The assembly validates each activity document
 *   against the schema of its `schemaVersion` before writing it, and refuses
 *   a document of a format the exporter does not list;
 * - `buildActivityEntries(context)`: the activity entries of the package,
 *   where `context` is `{ userId, dbQuery, now, logger }` (the teacher, the
 *   statement runner, the export time and the logger of the package being
 *   built). It resolves to `{ entries, format? }`, each entry
 *   `{ path: "activities/<n>/activity.json", kind: "activity_document",
 *   mediaType: "application/json", document }`, and writes nothing.
 *   `format`, one of `formats`, is the manifest's `activityFormat` for this
 *   package; without it, the exporter's `format`.
 */

/** The activity format of ethicapp-takeout/v1, the legacy tables'. */
export const LEGACY_ACTIVITY_FORMAT = "ethicapp-activity-export/v1";

/** The activity format of the generic item model (epic #1364, decision G). */
export const GENERIC_ACTIVITY_FORMAT = "ethicapp-activity-export/v2";

export const legacyActivityExporter = Object.freeze({
    format:     LEGACY_ACTIVITY_FORMAT,
    schemaFile: ACTIVITY_EXPORT_V1_SCHEMA_FILE,
    buildActivityEntries,
});

/**
 * The generic item model's activities as v2 documents, and, until #1380,
 * the activities launched before it as v1 documents
 * (generic-activity-entries.js says which and what the manifest names).
 */
export const genericActivityExporter = Object.freeze({
    format:     GENERIC_ACTIVITY_FORMAT,
    schemaFile: ACTIVITY_EXPORT_V2_SCHEMA_FILE,
    formats:    Object.freeze({
        [GENERIC_ACTIVITY_FORMAT]: ACTIVITY_EXPORT_V2_SCHEMA_FILE,
        [LEGACY_ACTIVITY_FORMAT]:  ACTIVITY_EXPORT_V1_SCHEMA_FILE,
    }),
    buildActivityEntries: buildGenericActivityEntries,
});

const nonEmptyString = value => typeof value === "string" && value !== "";

/**
 * The formats an exporter writes, each with its schema's path.
 * @param {{ format: string, schemaFile: string, formats?: Object }} exporter
 * @returns {Object<string, string>}
 */
export function activityFormatsOf(exporter) {
    return exporter.formats ?? { [exporter.format]: exporter.schemaFile };
}

/**
 * Throws a TypeError unless `exporter` has the shape described above.
 * @param {unknown} exporter
 * @returns {object} The exporter.
 */
export function assertActivityExporter(exporter) {
    const formats = exporter?.formats;
    const validFormats = formats === undefined || (
        formats !== null && typeof formats === "object"
        && Object.entries(formats).every(([format, schemaFile]) =>
            nonEmptyString(format) && nonEmptyString(schemaFile))
        && formats[exporter.format] === exporter.schemaFile
    );
    if (!nonEmptyString(exporter?.format)
        || !nonEmptyString(exporter.schemaFile)
        || typeof exporter.buildActivityEntries !== "function"
        || !validFormats) {
        throw new TypeError(
            "An activity exporter has a format, a schemaFile, a buildActivityEntries function"
            + " and, optionally, formats that map each format it writes to its schema."
        );
    }
    return exporter;
}
