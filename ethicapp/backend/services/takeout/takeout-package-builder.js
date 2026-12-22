import fs from "fs";
import path from "path";

import {
    PUBLIC_BASE_URL_VARIABLE,
    readPublicBaseUrl,
} from "../../config/public-base-url.config.js";
import {
    activityFormatsOf,
    assertActivityExporter,
    genericActivityExporter,
} from "./activity-exporter.js";
import { buildCaseEntries, buildDesignEntries } from "./content-entries.js";
import { PACKAGE_FORMAT, defaultDbQuery, defaultUploadsRoot } from "./content-shared.js";
import {
    MANIFEST_PATH,
    TakeoutPackageError,
    assertPackageConsistency,
    reconcileCaseEntries,
} from "./takeout-package-contents.js";
import { validateEntryDocument, validateManifest } from "./takeout-schemas.js";
import { createZipFileWriter } from "./zip-file-writer.js";

/**
 * The assembly of a teacher's takeout package, `ethicapp-takeout/v2` (#1332,
 * epic #1321; #1302, epic #1296 for v1): the package builder the takeout
 * processor calls for each claimed request (takeout-processor.js), which
 * writes the zip to the processor's partial file.
 *
 * 1. The case and design builders (#1300, #1332) and the activity exporter
 *    (activity-exporter.js) list the entries, all with the same export time.
 *    The design builder also gives the manifest's `designs`: one result per
 *    design, exported or left out.
 * 2. A case representation that does not validate, or whose `packagePath`s
 *    name files the package lacks (a PDF that could not be read), is left
 *    out with its pages, and its envelope says so
 *    (takeout-package-contents.js). Every path a document names must then be
 *    an entry.
 * 3. Each entry is written in the builders' order: JSON documents deflated,
 *    PDFs and PNGs stored as they are. Every JSON entry is validated before
 *    it is written: envelopes, representations, design documents (which the
 *    design builder exports only when they have the v2 shape) and activity
 *    documents, each against the schema of its `schemaVersion`, which must
 *    be one of the formats the activity exporter writes.
 * 4. `manifest.json` is written last, with every entry's byte count and
 *    SHA-256 and the activity format the exporter names for the package as
 *    `activityFormat`, once it validates.
 *
 * A JSON entry or a manifest that does not validate fails the package with
 * INVALID_PACKAGE_ENTRY: it would be a builder's error, and a package with a
 * hole the teacher cannot see is worse than a failure they can ask again
 * after. A design that cannot be exported does not fail the package: the
 * design builder leaves it out and the manifest lists it (#1296, review
 * decision 2). Errors carry an upper-case `code`, which the processor
 * records.
 */

export const MANIFEST_SCHEMA_VERSION = "takeout-manifest/v2";

export const TEACHER_NAME_SQL = `
    SELECT firstname, lastname, name
    FROM users
    WHERE id = $1
`;

// The manifest needs a name; an account with none gets this one.
export const FALLBACK_TEACHER_NAME = "EthicApp teacher";

/**
 * The name the manifest gives the teacher: first and last name, else the
 * legacy `name`.
 * @param {{ firstname?: unknown, lastname?: unknown, name?: unknown }} row
 * @returns {string}
 */
export function teacherDisplayName(row) {
    const text = value => (typeof value === "string" ? value.trim() : "");
    const fullName = [text(row.firstname), text(row.lastname)].filter(Boolean).join(" ");
    return fullName || text(row.name) || FALLBACK_TEACHER_NAME;
}

// What a log may say of a validation error: where and which rule, never the
// value or the message, which may quote it.
function errorLocations(errors) {
    return errors
        .slice(0, 10)
        .map(({ instanceLocation, keyword }) => ({ instanceLocation, keyword }));
}

function serialize(document) {
    return Buffer.from(`${JSON.stringify(document, null, 2)}\n`, "utf8");
}

/**
 * @param {Object} [options]
 * @param {string|null} [options.baseUrl] - The installation's public origin,
 *     the manifest's `source.baseUrl`; by default ETHICAPP_PUBLIC_BASE_URL
 *     (config/public-base-url.config.js). Without a valid one, every package
 *     fails with PUBLIC_BASE_URL_NOT_CONFIGURED.
 * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
 * @param {string} [options.uploadsPath] - Absolute uploads root.
 * @param {() => number|Date} [options.now]
 * @param {Object} [options.logger]
 * @param {Object} [options.fileSystem] - `fs`, or a fake with createReadStream
 *     and createWriteStream, for the zip; the builders use `fs.promises`.
 * @param {Object} [options.builders] - The case and design entry builders,
 *     for tests.
 * @param {Object} [options.activityExporter] - The activity part of the
 *     package (activity-exporter.js); by default the generic item model's
 *     (#1379), which falls back to v1 for activities launched before it.
 * @returns {(job: { request: object, outputPath: string }) => Promise<{ entryCount: number }>}
 */
export function createTakeoutPackageBuilder({
    baseUrl: configuredBaseUrl = readPublicBaseUrl().baseUrl,
    dbQuery = defaultDbQuery,
    uploadsPath = defaultUploadsRoot(),
    now = Date.now,
    logger = console,
    fileSystem = fs,
    builders = { buildCaseEntries, buildDesignEntries },
    activityExporter = genericActivityExporter,
} = {}) {
    assertActivityExporter(activityExporter);
    const activityFormats = activityFormatsOf(activityExporter);
    const uploadsRoot = path.resolve(uploadsPath);
    const { baseUrl } = readPublicBaseUrl({
        [PUBLIC_BASE_URL_VARIABLE]: configuredBaseUrl ?? "",
    });

    async function teacherName(userId) {
        const rows = await dbQuery(TEACHER_NAME_SQL, [userId]);
        if (rows.length === 0) {
            throw new TakeoutPackageError("TEACHER_NOT_FOUND", "The teacher's account is gone.");
        }
        return teacherDisplayName(rows[0]);
    }

    async function listEntries(userId, baseUrl, exportTime) {
        const at = () => exportTime;
        const cases = await builders.buildCaseEntries({
            userId, baseUrl, dbQuery, uploadsPath: uploadsRoot, now: at, logger,
        });
        const designs = await builders.buildDesignEntries({ userId, dbQuery, logger });
        const activities = await activityExporter.buildActivityEntries({
            userId, dbQuery, now: at, logger,
        });

        const entries = reconcileCaseEntries(
            [...cases.entries, ...designs.entries, ...activities.entries],
            logger
        );
        assertPackageConsistency(entries);
        const activityFormat = activities.format ?? activityExporter.format;
        if (!Object.hasOwn(activityFormats, activityFormat)) {
            throw new TakeoutPackageError("INVALID_PACKAGE_ENTRY",
                "The activity exporter named a format it does not write.");
        }
        return { entries, designs: designs.designs ?? [], activityFormat };
    }

    // The schema of an activity document: its format's, among the formats
    // the exporter writes; null for any other format.
    function activitySchemaFileOf(entry) {
        const format = entry.document?.schemaVersion;
        return typeof format === "string" && Object.hasOwn(activityFormats, format)
            ? activityFormats[format]
            : null;
    }

    function validateJsonEntry(entry) {
        if (entry.kind !== "activity_document") {
            return validateEntryDocument(entry.kind, entry.document);
        }
        const activitySchemaFile = activitySchemaFileOf(entry);
        if (activitySchemaFile === null) {
            return {
                valid:  false,
                errors: [{ instanceLocation: "#/schemaVersion", keyword: "enum" }],
            };
        }
        return validateEntryDocument(entry.kind, entry.document, { activitySchemaFile });
    }

    function assertValid(requestId, entryPath, result) {
        if (!result.valid) {
            logger.error(`[takeout] Takeout ${requestId}: ${entryPath} does not validate.`,
                errorLocations(result.errors));
            throw new TakeoutPackageError("INVALID_PACKAGE_ENTRY",
                `${entryPath} does not validate.`);
        }
    }

    return async function buildTakeoutPackage({ request, outputPath }) {
        const userId = Number(request?.userId);
        if (!baseUrl) {
            throw new TakeoutPackageError("PUBLIC_BASE_URL_NOT_CONFIGURED",
                `${PUBLIC_BASE_URL_VARIABLE} is missing or invalid.`);
        }
        const exportTime = new Date(now());
        const name = await teacherName(userId);
        const { entries, designs, activityFormat } = await listEntries(userId, baseUrl, exportTime);

        const writer = createZipFileWriter(outputPath, { mtime: exportTime, fileSystem });
        try {
            const listed = [];
            for (const entry of entries) {
                let written;
                if (entry.mediaType === "application/json") {
                    assertValid(request.id, entry.path, validateJsonEntry(entry));
                    written = await writer.addBytes(entry.path, serialize(entry.document));
                } else {
                    written = await writer.addFile(entry.path, entry.sourceFile);
                }
                listed.push({
                    path:      entry.path,
                    kind:      entry.kind,
                    mediaType: entry.mediaType,
                    ...written,
                });
            }

            const manifest = {
                schemaVersion: MANIFEST_SCHEMA_VERSION,
                kind:          "ethicapp_takeout_manifest",
                format:        PACKAGE_FORMAT,
                generatedAt:   exportTime.toISOString(),
                source:        { baseUrl },
                teacher:       { name },
                activityFormat,
                entries:       listed,
                designs,
            };
            assertValid(request.id, MANIFEST_PATH, validateManifest(manifest));
            await writer.addBytes(MANIFEST_PATH, serialize(manifest));
            await writer.finish();
            return { entryCount: listed.length };
        } catch (error) {
            await writer.abort();
            throw error;
        }
    };
}
