import { buildActivityEntries } from "./activity-entries.js";
import { ACTIVITY_EXPORT_V1_SCHEMA_FILE } from "./takeout-schemas.js";

/**
 * The activity part of a takeout package (#1332, epic #1321), behind an
 * interface. The generic item model epic (roadmap #1294) replaces the
 * current activity tables and implements this interface for the activity
 * documents of the new model; until then, the activity builder of
 * `ethicapp-takeout/v1` (#1301, activity-entries.js) implements it.
 *
 * An activity exporter is an object with:
 * - `format`: the `schemaVersion` of the activity documents it writes,
 *   which the manifest records as `activityFormat`. It must be one of that
 *   property's values in takeout-manifest-v2.schema.json;
 * - `schemaFile`: the path, under canonical-schemas/, of the schema of
 *   those documents. The assembly validates each document against it before
 *   writing it, and checks that its `schemaVersion` is `format`;
 * - `buildActivityEntries(context)`: the activity entries of the package,
 *   where `context` is `{ userId, dbQuery, now, logger }` (the teacher, the
 *   statement runner, the export time and the logger of the package being
 *   built). It resolves to `{ entries }`, each entry
 *   `{ path: "activities/<n>/activity.json", kind: "activity_document",
 *   mediaType: "application/json", document }`, and writes nothing.
 */

/** The activity format of ethicapp-takeout/v1, the current data model's. */
export const LEGACY_ACTIVITY_FORMAT = "ethicapp-activity-export/v1";

export const legacyActivityExporter = Object.freeze({
    format:     LEGACY_ACTIVITY_FORMAT,
    schemaFile: ACTIVITY_EXPORT_V1_SCHEMA_FILE,
    buildActivityEntries,
});

/**
 * Throws a TypeError unless `exporter` has the shape described above.
 * @param {unknown} exporter
 * @returns {object} The exporter.
 */
export function assertActivityExporter(exporter) {
    if (typeof exporter?.format !== "string" || exporter.format === ""
        || typeof exporter.schemaFile !== "string" || exporter.schemaFile === ""
        || typeof exporter.buildActivityEntries !== "function") {
        throw new TypeError(
            "An activity exporter has a format, a schemaFile and a buildActivityEntries function."
        );
    }
    return exporter;
}
