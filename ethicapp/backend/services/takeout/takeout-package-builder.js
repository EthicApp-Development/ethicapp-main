import fs from "fs";
import path from "path";

import {
    PUBLIC_BASE_URL_VARIABLE,
    readPublicBaseUrl,
} from "../../config/public-base-url.config.js";
import { buildActivityEntries } from "./activity-entries.js";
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
 * The assembly of a teacher's takeout package, `ethicapp-takeout/v1` (#1302,
 * epic #1296): the package builder the takeout processor calls for each
 * claimed request (takeout-processor.js), which writes the zip to the
 * processor's partial file.
 *
 * 1. The case and design builders (#1300) and the activity builder (#1301)
 *    list the entries, all with the same export time.
 * 2. A case representation that does not validate, or whose `packagePath`s
 *    name files the package lacks (a PDF that could not be read), is left
 *    out with its pages, and its envelope says so
 *    (takeout-package-contents.js). Every path a document names must then be
 *    an entry.
 * 3. Each entry is written in the builders' order: JSON documents deflated,
 *    PDFs and PNGs stored as they are. Every JSON entry is validated before
 *    it is written (envelopes, representations, activity documents), except
 *    design documents, which go out as stored with their result in the
 *    manifest (review decision 2).
 * 4. `manifest.json` is written last, with every entry's byte count and
 *    SHA-256, once it validates.
 *
 * A JSON entry or a manifest that does not validate fails the package with
 * INVALID_PACKAGE_ENTRY: it would be a builder's error, and a package with a
 * hole the teacher cannot see is worse than a failure they can ask again
 * after. Errors carry an upper-case `code`, which the processor records.
 */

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
 * @param {Object} [options.builders] - The entry builders, for tests.
 * @returns {(job: { request: object, outputPath: string }) => Promise<{ entryCount: number }>}
 */
export function createTakeoutPackageBuilder({
    baseUrl: configuredBaseUrl = readPublicBaseUrl().baseUrl,
    dbQuery = defaultDbQuery,
    uploadsPath = defaultUploadsRoot(),
    now = Date.now,
    logger = console,
    fileSystem = fs,
    builders = { buildCaseEntries, buildDesignEntries, buildActivityEntries },
} = {}) {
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
        const designs = await builders.buildDesignEntries({ userId, dbQuery });
        const activities = await builders.buildActivityEntries({
            userId, dbQuery, now: at, logger,
        });

        const entries = reconcileCaseEntries(
            [...cases.entries, ...designs.entries, ...activities.entries],
            logger
        );
        assertPackageConsistency(entries);
        return { entries, designValidations: designs.designValidations ?? [] };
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
        const { entries, designValidations } = await listEntries(userId, baseUrl, exportTime);

        const writer = createZipFileWriter(outputPath, { mtime: exportTime, fileSystem });
        try {
            const listed = [];
            for (const entry of entries) {
                let written;
                if (entry.mediaType === "application/json") {
                    assertValid(request.id, entry.path,
                        validateEntryDocument(entry.kind, entry.document));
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
                schemaVersion: "takeout-manifest/v1",
                kind:          "ethicapp_takeout_manifest",
                format:        PACKAGE_FORMAT,
                generatedAt:   exportTime.toISOString(),
                source:        { baseUrl },
                teacher:       { name },
                entries:       listed,
                designValidations,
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
