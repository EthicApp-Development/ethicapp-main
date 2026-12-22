import { buildGenericActivityEntries } from "./generic-activity-entries.js";
import { ACTIVITY_EXPORT_V2_SCHEMA_FILE } from "./takeout-schemas.js";

/**
 * The activity part of a takeout package (#1332, epic #1321), behind an
 * interface. The package builder uses the generic item model's exporter
 * (#1379, epic #1364), which writes `ethicapp-activity-export/v2`.
 *
 * An activity exporter is an object with:
 * - `format`: the `schemaVersion` of the activity documents it writes,
 *   which the manifest records as `activityFormat`. It must be one of that
 *   property's values in takeout-manifest-v2.schema.json;
 * - `schemaFile`: the path, under canonical-schemas/, of the schema of
 *   those documents. The assembly validates each activity document against
 *   it before writing it, and refuses a document of another format;
 * - `buildActivityEntries(context)`: the activity entries of the package,
 *   where `context` is `{ userId, dbQuery, now, logger }` (the teacher, the
 *   statement runner, the export time and the logger of the package being
 *   built). It resolves to `{ entries }`, each entry
 *   `{ path: "activities/<n>/activity.json", kind: "activity_document",
 *   mediaType: "application/json", document }`, and writes nothing.
 */

/** The activity format of the generic item model (epic #1364, decision G). */
export const GENERIC_ACTIVITY_FORMAT = "ethicapp-activity-export/v2";

/** The generic item model's activities as v2 documents. */
export const genericActivityExporter = Object.freeze({
    format:               GENERIC_ACTIVITY_FORMAT,
    schemaFile:           ACTIVITY_EXPORT_V2_SCHEMA_FILE,
    buildActivityEntries: buildGenericActivityEntries,
});

const nonEmptyString = value => typeof value === "string" && value !== "";

/**
 * Throws a TypeError unless `exporter` has the shape described above.
 * @param {unknown} exporter
 * @returns {object} The exporter.
 */
export function assertActivityExporter(exporter) {
    if (!nonEmptyString(exporter?.format)
        || !nonEmptyString(exporter.schemaFile)
        || typeof exporter.buildActivityEntries !== "function") {
        throw new TypeError(
            "An activity exporter has a format, a schemaFile and a buildActivityEntries function."
        );
    }
    return exporter;
}
