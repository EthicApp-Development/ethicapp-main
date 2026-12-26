import fs from "fs";
import path from "path";

import {
    caseDocumentsJsonSql,
    normalizeCaseDocumentSummaries,
} from "../../helpers/case-documents.js";
import { caseDocumentAuthor } from "../../helpers/case-document-author.js";
import { caseVideosJsonSql, normalizeCaseVideoSummaries } from "../../helpers/case-videos.js";
import { resolveUploadFile } from "./content-files.js";
import { validateRepresentation } from "./content-schemas.js";
import {
    PACKAGE_FORMAT,
    assertTakeoutUserId,
    caseDirectory,
    caseEnvelopePath,
    defaultDbQuery,
    defaultUploadsRoot,
    exportTime,
    isoDateTimeOrNull,
    normalizeTagCodes,
    packageUuid,
    tagCodesJsonSql,
    textOrNull,
} from "./content-shared.js";

/**
 * The case entries of a takeout package (#1300, epic #1296): every case the
 * teacher created, archived ones included, as an envelope
 * (takeout-case-envelope/v1) with its PDF, the package copy of its rendered
 * representation and its rendered pages. canonical-schemas/takeout/README.md
 * ("Case envelopes") is the contract.
 *
 * - Authors go by name, order, primary flag and whether the entry is linked
 *   to the teacher's account. No email is selected from the database.
 * - The PDF is copied wherever `pdf_path` points inside the uploads root: the
 *   case's own upload, a seed asset, or the source case's PDF for a copy
 *   whose PDF copy failed. `files.pdf` is null when it cannot be read.
 * - The representation and the pages are exported only for a completed
 *   render whose manifest can be read, whose pages are all readable, and
 *   whose package copy validates; otherwise `files.representation` is null
 *   and there are no pages.
 */

export const CASE_ENVELOPE_SCHEMA_VERSION = "takeout-case-envelope/v1";
export const CASE_ENVELOPE_KIND = "ethicapp_takeout_case_envelope";

const SOURCE_PACKAGE_PATH = "source/case.pdf";
const RENDERED_PAGE_PACKAGE_PATH = /^rendered\/page-[1-9][0-9]*\.png$/;

export const OWN_CASES_SQL = `
    SELECT c.id,
           c.case_uuid,
           c.title,
           c.pdf_path,
           c.language_code,
           c.license_code,
           c.attribution_text,
           c.rights_status,
           c.license_notes,
           c.permission_statement,
           c.commercial_source,
           COALESCE(c.archived, false) AS archived,
           -- timestamp without time zone, written by now() in the session's
           -- time zone: read back as an instant in that zone, so that the
           -- envelope's ISO time does not depend on the Node process's TZ.
           c.created_at::timestamptz AS created_at,
           c.updated_at::timestamptz AS updated_at,
           original_case.case_uuid AS original_case_uuid,
           imported_from_case.case_uuid AS imported_from_case_uuid,
           c.source_case_title,
           c.source_case_author,
           c.source_case_license_code,
           c.author_firstname AS legacy_author_firstname,
           c.author_lastname AS legacy_author_lastname,
           EXISTS (
               SELECT 1
               FROM users u
               WHERE u.id = $1
                 AND LOWER(u.mail) = LOWER(c.author_email)
           ) AS legacy_author_is_teacher,
           COALESCE((
               SELECT json_agg(json_build_object(
                   'firstname', a.author_firstname,
                   'lastname', a.author_lastname,
                   'primary', COALESCE(ca.is_primary, false),
                   'isTeacher', COALESCE(ca.user_id = $1, false)
               ) ORDER BY ca.author_order, a.id)
               FROM ethical_cases_authors ca
               INNER JOIN ethical_case_author a ON a.id = ca.author_id
               WHERE ca.case_id = c.id
           ), '[]'::json) AS authors,
           ${tagCodesJsonSql("ethical_cases_tags", "case_id", "c")} AS tags,
           ${caseVideosJsonSql("c")} AS videos,
           ${caseDocumentsJsonSql("c")} AS documents,
           prj.status AS render_status,
           prj.manifest_path AS render_manifest_path
    FROM ethical_cases c
    LEFT JOIN ethical_cases original_case ON original_case.id = c.original_case_id
    LEFT JOIN ethical_cases imported_from_case ON imported_from_case.id = c.imported_from_case_id
    LEFT JOIN pdf_render_jobs prj
        ON prj.owner_type = 'case'
       AND prj.owner_id = c.id
    WHERE c.creator = $1
    ORDER BY c.id
`;

function caseAuthors(row) {
    const authors = Array.isArray(row.authors) ? row.authors : [];
    if (authors.length > 0) {
        return authors.map(author => ({
            firstname: String(author.firstname ?? ""),
            lastname:  String(author.lastname ?? ""),
            primary:   author.primary === true,
            isTeacher: author.isTeacher === true,
        }));
    }
    // A case without author entries, as the cases API shows it: its own
    // author columns as the primary author.
    if (!row.legacy_author_firstname && !row.legacy_author_lastname) {
        return [];
    }
    return [{
        firstname: String(row.legacy_author_firstname ?? ""),
        lastname:  String(row.legacy_author_lastname ?? ""),
        primary:   true,
        isTeacher: row.legacy_author_is_teacher === true,
    }];
}

function caseDocuments(value) {
    return normalizeCaseDocumentSummaries(value).map(document => ({
        kind:        document.kind,
        product:     document.product,
        externalId:  document.id,
        resourceKey: document.resourceKey ?? null,
    }));
}

/**
 * The package copy of a stored representation manifest
 * (canonical-schemas/takeout/README.md, "Representation"): without the
 * source installation's storage paths and URLs, without the author's email
 * or a name that is null or blank, with `metadata.export` set. Every
 * `packagePath` is kept as the worker wrote it.
 * @param {object} stored - The manifest as the PDF render worker stores it.
 * @param {{ exportedAt: string, baseUrl: string }} exportInfo
 * @returns {object}
 */
export function packageRepresentation(stored, { exportedAt, baseUrl }) {
    const copy = structuredClone(stored);
    if (copy?.metadata?.source && typeof copy.metadata.source === "object") {
        delete copy.metadata.source.storagePath;
    }
    if (copy?.metadata?.author && typeof copy.metadata.author === "object") {
        // Without the email, and without a name that is null or blank, as a
        // manifest written before #1455 may hold.
        copy.metadata.author = caseDocumentAuthor({
            firstname: copy.metadata.author.firstname,
            lastname:  copy.metadata.author.lastname,
        });
    }
    for (const image of Array.isArray(copy?.content?.images) ? copy.content.images : []) {
        if (image && typeof image === "object") {
            delete image.url;
            delete image.storagePath;
        }
    }
    if (copy?.metadata && typeof copy.metadata === "object") {
        copy.metadata.export = {
            exportedAt,
            sourceInstance: baseUrl,
            packageFormat:  PACKAGE_FORMAT,
        };
    }
    return copy;
}

async function readJsonFile(filePath, fileSystem) {
    try {
        return JSON.parse(await fileSystem.readFile(filePath, "utf8"));
    } catch {
        return null;
    }
}

/**
 * The representation and rendered pages of a case, or a reason why they are
 * left out.
 */
async function representationOf(row, caseUuid, context) {
    if (row.render_status !== "completed") {
        return { skipped: null };
    }
    const manifestPublicPath = row.render_manifest_path
        || `/uploads/cases/${row.id}/representation.json`;
    const manifestFile = await resolveUploadFile(context.uploadsRoot, manifestPublicPath,
        context.fileSystem);
    if (!manifestFile) {
        return { skipped: "manifest_unreadable" };
    }
    const stored = await readJsonFile(manifestFile, context.fileSystem);
    if (!stored || typeof stored !== "object") {
        return { skipped: "manifest_unreadable" };
    }
    if (packageUuid(stored.metadata?.caseUuid) !== caseUuid
        || stored.metadata?.source?.packagePath !== SOURCE_PACKAGE_PATH) {
        return { skipped: "manifest_mismatch" };
    }

    const document = packageRepresentation(stored, context.exportInfo);
    const images = Array.isArray(document.content?.images) ? document.content.images : [];
    const packagePaths = images.map(image => image?.packagePath);
    if (packagePaths.some(packagePath => !RENDERED_PAGE_PACKAGE_PATH.test(String(packagePath)))
        || new Set(packagePaths).size !== packagePaths.length) {
        return { skipped: "manifest_mismatch" };
    }
    if (!validateRepresentation(document).valid) {
        return { skipped: "representation_invalid" };
    }

    const pages = [];
    const ordered = [...images].sort((left, right) => left.sequenceNumber - right.sequenceNumber);
    for (const image of ordered) {
        const sourceFile = await resolveUploadFile(context.uploadsRoot,
            `/uploads/cases/${row.id}/${image.packagePath}`, context.fileSystem);
        if (!sourceFile) {
            return { skipped: "rendered_page_unreadable" };
        }
        pages.push({ packagePath: `${caseDirectory(caseUuid)}/${image.packagePath}`, sourceFile });
    }
    return { document, pages };
}

/**
 * The envelope of a case and the entries of the files it lists.
 */
async function caseEntries(row, context) {
    const caseUuid = packageUuid(row.case_uuid);
    const directory = caseDirectory(caseUuid);
    const entries = [];

    const pdfSource = await resolveUploadFile(context.uploadsRoot, row.pdf_path,
        context.fileSystem);
    const pdfPath = pdfSource ? `${directory}/${SOURCE_PACKAGE_PATH}` : null;
    if (!pdfSource) {
        context.logger.warn("Takeout: a case's PDF cannot be read; its envelope has no PDF.", {
            caseId: row.id,
        });
    }

    const representation = await representationOf(row, caseUuid, context);
    if (representation.skipped) {
        context.logger.warn("Takeout: a case's rendered representation is left out.", {
            caseId: row.id,
            reason: representation.skipped,
        });
    }
    const representationPath = representation.document ? `${directory}/representation.json` : null;
    const pages = representation.pages ?? [];

    const envelope = {
        schemaVersion: CASE_ENVELOPE_SCHEMA_VERSION,
        kind:          CASE_ENVELOPE_KIND,
        caseUuid,
        title:         String(row.title ?? ""),
        languageCode:  textOrNull(row.language_code),
        licenseCode:   textOrNull(row.license_code),
        attribution:   textOrNull(row.attribution_text),
        rights:        {
            status:              textOrNull(row.rights_status),
            licenseNotes:        textOrNull(row.license_notes),
            permissionStatement: textOrNull(row.permission_statement),
            commercialSource:    textOrNull(row.commercial_source),
        },
        authors: caseAuthors(row),
        tags:    normalizeTagCodes(row.tags),
        videos:  normalizeCaseVideoSummaries(row.videos)
            .map(video => ({ youtubeVideoId: video.youtubeVideoId })),
        documents: caseDocuments(row.documents),
        archived:  row.archived === true,
        createdAt: isoDateTimeOrNull(row.created_at),
        updatedAt: isoDateTimeOrNull(row.updated_at),
        lineage:   {
            originalCaseUuid:     packageUuid(row.original_case_uuid),
            importedFromCaseUuid: packageUuid(row.imported_from_case_uuid),
            sourceTitle:          textOrNull(row.source_case_title),
            sourceAuthor:         textOrNull(row.source_case_author),
            sourceLicenseCode:    textOrNull(row.source_case_license_code),
        },
        files: {
            pdf:            pdfPath,
            representation: representationPath,
            renderedPages:  pages.map(page => page.packagePath),
        },
    };

    entries.push({
        path:      caseEnvelopePath(caseUuid),
        kind:      "case_envelope",
        mediaType: "application/json",
        document:  envelope,
    });
    if (pdfSource) {
        entries.push({
            path:       pdfPath,
            kind:       "case_pdf",
            mediaType:  "application/pdf",
            sourceFile: pdfSource,
        });
    }
    if (representation.document) {
        entries.push({
            path:      representationPath,
            kind:      "case_representation",
            mediaType: "application/json",
            document:  representation.document,
        });
    }
    for (const page of pages) {
        entries.push({
            path:       page.packagePath,
            kind:       "case_rendered_page",
            mediaType:  "image/png",
            sourceFile: page.sourceFile,
        });
    }
    return entries;
}

function assertBaseUrl(baseUrl) {
    if (typeof baseUrl !== "string" || !/^https?:\/\/\S+$/.test(baseUrl)) {
        throw new TypeError("The case builder needs the installation's http(s) base URL.");
    }
}

/**
 * The case entries of the teacher's takeout package. See content-entries.js
 * for the builder contract.
 * @param {Object} options
 * @param {number} options.userId - The teacher.
 * @param {string} options.baseUrl - The installation's public base URL, for
 *     `metadata.export.sourceInstance` of each representation (the manifest's
 *     `source.baseUrl`).
 * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
 * @param {string} [options.uploadsPath] - Absolute uploads root.
 * @param {() => number|Date} [options.now]
 * @param {Object} [options.fileSystem] - fs.promises, or a fake.
 * @param {Object} [options.logger]
 * @returns {Promise<{ entries: Array<object> }>}
 */
export async function buildCaseEntries({
    userId,
    baseUrl,
    dbQuery = defaultDbQuery,
    uploadsPath = defaultUploadsRoot(),
    now = Date.now,
    fileSystem = fs.promises,
    logger = console,
} = {}) {
    assertTakeoutUserId(userId);
    assertBaseUrl(baseUrl);
    const context = {
        uploadsRoot: path.resolve(uploadsPath),
        fileSystem,
        logger,
        exportInfo:  { exportedAt: exportTime(now), baseUrl },
    };

    const rows = await dbQuery(OWN_CASES_SQL, [Number(userId)]);
    const entries = [];
    for (const row of rows) {
        entries.push(...await caseEntries(row, context));
    }
    return { entries };
}
