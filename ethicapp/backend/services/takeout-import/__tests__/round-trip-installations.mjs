// Helpers of the takeout round-trip suite (#1467): two installations on one
// PostgreSQL server, the source's teacher materials written with the
// statements and helpers the case and design routes use, the real export and
// the real import pipeline, and the views the suite compares. This file is a
// test helper, not a test: its name does not end in .integration-test.mjs.
/* global AbortController */
import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import pg from "pg";

import { replaceCaseDocuments } from "../../../helpers/case-documents.js";
import {
    CASE_COPY_SOURCE_COLUMNS_SQL,
    buildCaseCopyInsert,
    copyCasePdfIfPresent,
    copyCaseRelatedRows,
    uploadPublicPathToAbsolute,
} from "../../../helpers/case-copy.js";
import { replaceCaseVideos } from "../../../helpers/case-videos.js";
import { buildDesignCopyDocument } from "../../../helpers/design-copy.js";
import { validateDesign } from "../../../helpers/design-validation.js";
import { getDesignAuthorName } from "../../../helpers/sharing-policy-helper.js";
import { ENQUEUE_CASE_JOB_SQL } from "../../../workers/pdf-render-job-statements.js";
import { createTakeoutPackageBuilder } from "../../takeout/takeout-package-builder.js";
import { createCaseImporter } from "../case-importer.js";
import { createDesignImporter } from "../design-importer.js";
import { createImportPipeline } from "../import-pipeline.js";
import { takeoutImportPackagePath } from "../import-paths.js";
import { pdfBytes } from "./takeout-import-fixtures.mjs";

export const SOURCE_BASE_URL = "https://source.ethicapp.example.org";
export const REGISTERED_SERVICE_ID = "it-registered-service";

const silentLogger = { info() {}, warn() {}, error() {} };

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

/**
 * An installation: a database with a pool of its own and an uploads root.
 * @param {{ name: string, connectionString: string, uploadsRoot: string }} options
 */
export function openInstallation({ name, connectionString, uploadsRoot }) {
    const pool = new pg.Pool({ connectionString, max: 6 });
    fs.mkdirSync(uploadsRoot, { recursive: true });
    return {
        name,
        pool,
        uploadsRoot,
        query: async (sql, params = []) => (await pool.query(sql, params)).rows,
        async transaction(work) {
            const client = await pool.connect();
            try {
                await client.query("BEGIN");
                const result = await work(client);
                await client.query("COMMIT");
                return result;
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }
        },
        close: () => pool.end(),
    };
}

/** A teacher account. */
export async function createTeacher(db, { firstname, lastname }) {
    const mail = `it-1467-${firstname.toLowerCase()}-${randomUUID()}@integration.test`;
    const [row] = await db.query(`
        INSERT INTO users (name, firstname, lastname, mail, role)
        VALUES ($1, $2, $3, $4, 'P')
        RETURNING id
    `, [`${firstname} ${lastname}`, firstname, lastname, mail]);
    return { id: Number(row.id), firstname, lastname, mail };
}

/**
 * A taxonomy with categories and tags, as the taxonomy seeds write them.
 * @param {object} db
 * @param {{ code: string, version: string, tags: Array<{ category: string, tag: string,
 *   cases: boolean, designs: boolean }> }} taxonomy
 * @returns {Promise<Map<string, number>>} Tag ids by "category/tag".
 */
export async function createTaxonomy(db, { code, version, tags }) {
    await db.query("INSERT INTO tag_taxonomies (code, version) VALUES ($1, $2)", [code, version]);
    const ids = new Map();
    for (const { category, tag, cases, designs } of tags) {
        const [categoryRow] = await db.query(`
            INSERT INTO tag_categories (taxonomy_code, code, usable_for_cases, usable_for_designs)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (taxonomy_code, code) DO UPDATE SET code = EXCLUDED.code
            RETURNING id
        `, [code, category, cases, designs]);
        const [tagRow] = await db.query(`
            INSERT INTO tags (category_id, code, usable_for_cases, usable_for_designs)
            VALUES ($1, $2, $3, $4)
            RETURNING id
        `, [categoryRow.id, tag, cases, designs]);
        ids.set(`${category}/${tag}`, Number(tagRow.id));
    }
    return ids;
}

function writeUpload(db, publicPath, bytes) {
    const absolutePath = uploadPublicPathToAbsolute(publicPath, db.uploadsRoot);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, bytes);
    return absolutePath;
}

// Queues the render of a case's PDF with the statement the case routes'
// enqueue uses.
async function queueRender(client, db, caseId, pdfPath) {
    const bytes = fs.readFileSync(uploadPublicPathToAbsolute(pdfPath, db.uploadsRoot));
    await client.query(ENQUEUE_CASE_JOB_SQL,
        [caseId, pdfPath, sha256(bytes), bytes.length, JSON.stringify({ reason: "case_created" })]);
}

// The case's authors, as replaceCaseAuthors (controllers/cases.js) writes
// them: each author entry by email, linked to the account with that email.
async function replaceCaseAuthors(client, caseId, authors) {
    await client.query("DELETE FROM ethical_cases_authors WHERE case_id = $1", [caseId]);
    for (const [index, author] of authors.entries()) {
        const { rows: [user] } = await client.query(
            "SELECT id FROM users WHERE LOWER(mail) = LOWER($1) LIMIT 1", [author.email]);
        const { rows: [entry] } = await client.query(`
            INSERT INTO ethical_case_author (author_firstname, author_lastname, author_email)
            VALUES ($1, $2, $3)
            ON CONFLICT ((LOWER(author_email))) DO UPDATE
            SET author_firstname = EXCLUDED.author_firstname,
                author_lastname = EXCLUDED.author_lastname,
                author_email = EXCLUDED.author_email,
                updated_at = NOW()
            RETURNING id
        `, [author.firstname, author.lastname, author.email]);
        await client.query(`
            INSERT INTO ethical_cases_authors (case_id, author_id, user_id, author_order, is_primary)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (case_id, author_id) DO UPDATE
            SET user_id = EXCLUDED.user_id,
                author_order = EXCLUDED.author_order,
                is_primary = EXCLUDED.is_primary,
                updated_at = NOW()
        `, [caseId, entry.id, user?.id ?? null, index + 1, author.primary === true]);
    }
}

// The item's tags, as replaceCaseTags and replaceDesignTags write them.
async function replaceTags(client, { table, column }, itemId, tagIds, assignedBy) {
    await client.query(`DELETE FROM ${table} WHERE ${column} = $1`, [itemId]);
    for (const tagId of tagIds) {
        await client.query(`
            INSERT INTO ${table} (${column}, tag_id, assigned_by)
            VALUES ($1, $2, $3)
            ON CONFLICT (${column}, tag_id) DO UPDATE SET assigned_by = EXCLUDED.assigned_by
        `, [itemId, tagId, assignedBy]);
    }
}

const CASE_TAGS = { table: "ethical_cases_tags", column: "case_id" };
const DESIGN_TAGS = { table: "designs_tags", column: "design_id" };

/**
 * A case as POST /cases creates it: the row with the primary author's names
 * in its legacy columns, the uploaded PDF in the case's directory, its
 * authors, tags, videos and documents, and its render queued.
 */
export async function createCase(db, teacher, {
    title,
    authors,
    tagIds = [],
    videoIds = [],
    documents = [],
    licenseCode = "CC-BY-4.0",
    attribution = null,
    rights = {},
    languageCode = "es_CL",
    visibility = "private",
}) {
    return db.transaction(async (client) => {
        const { rows: [{ id }] } = await client.query(
            "SELECT nextval(pg_get_serial_sequence('ethical_cases', 'id')) AS id");
        const caseId = Number(id);
        const pdfPath = `/uploads/cases/${caseId}/case.pdf`;
        writeUpload(db, pdfPath, pdfBytes(3000 + caseId % 97));
        const primary = authors.find(author => author.primary) ?? authors[0];
        const { rows: [row] } = await client.query(`
            INSERT INTO ethical_cases
                (id, title, author_firstname, author_lastname, author_email, pdf_path, creator,
                 visibility, license_code, attribution_text, rights_status, license_notes,
                 permission_statement, commercial_source, language_code)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
            RETURNING id, case_uuid::text AS case_uuid
        `, [caseId, title, primary.firstname, primary.lastname, primary.email, pdfPath, teacher.id,
            visibility, licenseCode, attribution, rights.status ?? "own_work",
            rights.licenseNotes ?? null, rights.permissionStatement ?? null,
            rights.commercialSource ?? null, languageCode]);
        await replaceCaseAuthors(client, caseId, authors);
        await replaceTags(client, CASE_TAGS, caseId, tagIds, teacher.id);
        await replaceCaseVideos(client, caseId, videoIds);
        await replaceCaseDocuments(client, caseId, documents);
        await queueRender(client, db, caseId, pdfPath);
        return { id: caseId, uuid: row.case_uuid, pdfPath };
    });
}

/**
 * The case's render completed, as the PDF render worker leaves it: the
 * manifest and `pageCount` page images in the case's directory.
 */
export async function completeRender(db, caseRow, pageCount) {
    const images = [];
    for (let page = 1; page <= pageCount; page += 1) {
        const publicPath = `/uploads/cases/${caseRow.id}/rendered/page-${page}.png`;
        const bytes = Buffer.from(`\x89PNG page ${page} of ${caseRow.uuid}`);
        writeUpload(db, publicPath, bytes);
        images.push({
            sequenceNumber: page,
            pageNumber:     page,
            contentType:    "image/png",
            width:          100,
            height:         120,
            url:            publicPath,
            packagePath:    `rendered/page-${page}.png`,
            storagePath:    publicPath,
            sha256:         sha256(bytes),
            byteCount:      bytes.length,
        });
    }
    const manifestPath = `/uploads/cases/${caseRow.id}/representation.json`;
    writeUpload(db, manifestPath, JSON.stringify({
        schemaVersion: "case-document-representation/v1",
        kind:          "ethical_case_document",
        metadata:      {
            caseUuid:  caseRow.uuid,
            title:     "A rendered case",
            author:    { firstname: "Ana", lastname: "Rojas", email: "it-1467-ana@integration.test" },
            createdAt: "2026-03-02T14:05:00.000Z",
            source:    {
                format:      "pdf",
                contentType: "application/pdf",
                pageCount,
                storagePath: caseRow.pdfPath,
                packagePath: "source/case.pdf",
            },
            imageRepresentation: { status: "completed", format: "png", resolution: { dpi: 150, unit: "dpi" } },
        },
        content: { text: { contentType: "text/plain", content: "The case text" }, images },
    }));
    await db.query(`
        UPDATE pdf_render_jobs
        SET status = 'completed', started_at = now(), completed_at = now(), attempt_count = 1,
            page_count = $2, manifest_path = $3, metadata = '{}'::jsonb
        WHERE owner_type = 'case' AND owner_id = $1
    `, [caseRow.id, pageCount, manifestPath]);
}

/**
 * A copy of another teacher's case, as POST /cases/:id/import makes it, with
 * the case copy helpers (helpers/case-copy.js): the source's columns,
 * provenance, PDF, authors, tags, videos and documents.
 */
export async function copyCase(db, teacher, sourceCaseId, { title }) {
    return db.transaction(async (client) => {
        const { rows: [sourceCase] } = await client.query(
            `SELECT ${CASE_COPY_SOURCE_COLUMNS_SQL} FROM ethical_cases WHERE id = $1`, [sourceCaseId]);
        const { rows: [{ id }] } = await client.query(
            "SELECT nextval(pg_get_serial_sequence('ethical_cases', 'id')) AS id");
        const caseId = Number(id);
        const pdfPath = `/uploads/cases/${caseId}/case.pdf`;
        if (!await copyCasePdfIfPresent(sourceCase.pdf_path, pdfPath, db.uploadsRoot)) {
            throw new Error("The source case's PDF could not be copied.");
        }
        const insert = buildCaseCopyInsert({
            caseId, sourceCase, title, pdfPath, creator: teacher.id, visibility: "private",
        });
        const { rows: [row] } = await client.query(insert.sql, insert.params);
        await copyCaseRelatedRows(client, {
            sourceCaseId, targetCaseId: caseId, assignedBy: teacher.id,
        });
        await queueRender(client, db, caseId, pdfPath);
        return { id: caseId, uuid: row.case_uuid, pdfPath };
    });
}

/** Archives a case, as PATCH /cases/:id/archive does. */
export async function archiveCase(db, teacher, caseId) {
    await db.query(`
        UPDATE ethical_cases
        SET archived = true, updated_at = NOW()
        WHERE id = $1 AND creator = $2
    `, [caseId, teacher.id]);
}

/**
 * A design as POST /designs creates it: the document with its completeness
 * (validateDesign) and its tags.
 */
export async function createDesign(db, teacher, {
    document,
    caseId = null,
    visibility = "private",
    licenseCode = "CC-BY-SA-4.0",
    attribution = null,
    languageCode = "es_CL",
    tagIds = [],
}) {
    const { completenessErrors } = validateDesign(document);
    return db.transaction(async (client) => {
        const { rows: [row] } = await client.query(`
            INSERT INTO designs (creator, design, case_id, visibility, public, license_code,
                                 attribution_text, language_code, complete, completeness_errors)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            RETURNING id, design_uuid::text AS design_uuid
        `, [teacher.id, JSON.stringify(document), caseId, visibility, visibility === "public",
            licenseCode, attribution, languageCode, completenessErrors.length === 0,
            JSON.stringify(completenessErrors)]);
        await replaceTags(client, DESIGN_TAGS, row.id, tagIds, teacher.id);
        return { id: Number(row.id), uuid: row.design_uuid };
    });
}

/**
 * A copy of another teacher's public design without a case, as
 * POST /designs/:id/duplicate makes it: the copy document
 * (buildDesignCopyDocument), the provenance and the source's tags.
 */
export async function copyDesign(db, teacher, sourceDesignId, { title }) {
    return db.transaction(async (client) => {
        const { rows: [design] } = await client.query(`
            SELECT d.*, u.firstname AS creator_firstname, u.lastname AS creator_lastname,
                   u.name AS creator_name, u.mail AS creator_email,
                   u.anonymized_at IS NOT NULL AS creator_anonymized
            FROM designs d
            LEFT JOIN users u ON u.id = d.creator
            WHERE d.id = $1
        `, [sourceDesignId]);
        const document = buildDesignCopyDocument(design.design, { title });
        const { completenessErrors } = validateDesign(document);
        const sourceAuthor = getDesignAuthorName(design, design.design);
        const { rows: [row] } = await client.query(`
            INSERT INTO designs
                (creator, design, case_id, visibility, public, license_code, attribution_text,
                 original_design_id, imported_from_design_id, source_design_title,
                 source_design_author, source_design_license_code, is_editable_copy, language_code,
                 archived, complete, completeness_errors)
            VALUES ($1, $2, NULL, 'private', false, 'CC-BY-SA-4.0', $3, $4, $5, $6, $7, $8, true, $9,
                    false, $10, $11)
            RETURNING id, design_uuid::text AS design_uuid
        `, [teacher.id, JSON.stringify(document), `Adapted from ${design.design.title}.`,
            design.original_design_id || design.id, design.id, design.design.title, sourceAuthor,
            design.license_code, design.language_code, completenessErrors.length === 0,
            JSON.stringify(completenessErrors)]);
        await client.query(`
            INSERT INTO designs_tags (design_id, tag_id, assigned_by)
            SELECT $1, dt.tag_id, $3 FROM designs_tags dt WHERE dt.design_id = $2
        `, [row.id, design.id, teacher.id]);
        return { id: Number(row.id), uuid: row.design_uuid };
    });
}

/**
 * A design the cutover left as stored (a v1 document, or one it could not
 * convert), with no completeness.
 */
export async function insertStoredDesign(db, teacher, { document, caseId = null }) {
    const [row] = await db.query(`
        INSERT INTO designs (creator, design, case_id)
        VALUES ($1, $2::jsonb, $3)
        RETURNING id, design_uuid::text AS design_uuid
    `, [teacher.id, JSON.stringify(document), caseId]);
    return { id: Number(row.id), uuid: row.design_uuid };
}

/** Archives a design, as PATCH /designs/:id/archive does. */
export async function archiveDesign(db, designId) {
    await db.query("UPDATE designs SET archived = true WHERE id = $1", [designId]);
}

/**
 * Runs `work` with the Node process in `timeZone`, so that a timestamp
 * without time zone that node-postgres reads as local time would be read
 * in a zone other than the database session's.
 */
export async function inProcessTimeZone(timeZone, work) {
    const previous = process.env.TZ;
    process.env.TZ = timeZone;
    try {
        return await work();
    } finally {
        if (previous === undefined) {
            delete process.env.TZ;
        } else {
            process.env.TZ = previous;
        }
    }
}

/** The teacher's package, built by the export's assembly (POST /takeout's builder). */
export async function exportPackage(source, teacher, outputPath) {
    const build = createTakeoutPackageBuilder({
        baseUrl:     SOURCE_BASE_URL,
        dbQuery:     source.query,
        uploadsPath: source.uploadsRoot,
        logger:      silentLogger,
    });
    await build({ request: { id: randomUUID(), userId: teacher.id }, outputPath });
    return outputPath;
}

/**
 * Imports a package into an installation as `teacher`, with the real
 * pipeline (package reader, case and design importers), as the import
 * processor runs it for a claimed import.
 * @returns {Promise<{ summary: object, importId: string }>}
 */
export async function importPackage(target, teacher, packagePath, {
    registered = [REGISTERED_SERVICE_ID],
} = {}) {
    const runImport = createImportPipeline({
        caseImporter: createCaseImporter({
            getPool:     async () => target.pool,
            uploadsRoot: target.uploadsRoot,
            logger:      silentLogger,
        }),
        designImporter: createDesignImporter({
            getPool:              async () => target.pool,
            registeredServiceIds: async () => registered,
            logger:               silentLogger,
        }),
        maxPackageBytes: () => 100 * 1024 * 1024,
    });
    const importId = randomUUID();
    await target.query(`
        INSERT INTO takeout_imports (id, user_id, status, file_path, size_bytes, stage)
        VALUES ($1, $2, 'processing', $3, $4, 'validating')
    `, [importId, teacher.id, takeoutImportPackagePath(teacher.id, importId),
        fs.statSync(packagePath).size]);
    const { summary } = await runImport({
        importRequest:  { id: importId, userId: teacher.id },
        packagePath,
        signal:         new AbortController().signal,
        reportProgress: async () => true,
    });
    await target.query(`
        UPDATE takeout_imports
        SET status = 'completed', finished_at = now(), file_path = NULL, summary = $2::jsonb
        WHERE id = $1
    `, [importId, JSON.stringify(summary)]);
    return { summary, importId };
}

const IMPORTED_AUTHOR_EMAIL = /^takeout-author-\d+@imported\.invalid$/u;

/** An author email as the views show it: the .invalid addresses of the import as one placeholder. */
function viewEmail(email) {
    return typeof email === "string" && IMPORTED_AUTHOR_EMAIL.test(email) ? "<imported.invalid>" : email;
}

const iso = value => (value instanceof Date ? value.toISOString() : value);

function fileSha256(db, publicPath) {
    const absolutePath = uploadPublicPathToAbsolute(publicPath, db.uploadsRoot);
    return absolutePath && fs.existsSync(absolutePath) ? sha256(fs.readFileSync(absolutePath)) : null;
}

/**
 * Everything an installation holds of one case, by UUID, as the suite
 * compares it: every column of the row (times as instants, to the
 * millisecond, as node-postgres reads them), the authors with their emails
 * and to whom each entry is linked, the tags by code, the videos, the
 * documents, the PDF's SHA-256, the files of the case's directory and its
 * render jobs. Null when there is no such case.
 */
export async function caseView(db, caseUuid) {
    const [row] = await db.query(`
        SELECT to_jsonb(c) - 'created_at' - 'updated_at' AS row,
               c.created_at::timestamptz AS created_at,
               c.updated_at::timestamptz AS updated_at
        FROM ethical_cases c
        WHERE c.case_uuid = $1::uuid
    `, [caseUuid]);
    if (!row) {
        return null;
    }
    const caseId = row.row.id;
    const creator = row.row.creator;
    const authors = await db.query(`
        SELECT a.author_firstname AS firstname, a.author_lastname AS lastname,
               a.author_email AS email, ca.user_id, ca.author_order AS "order",
               ca.is_primary AS primary
        FROM ethical_cases_authors ca
        JOIN ethical_case_author a ON a.id = ca.author_id
        WHERE ca.case_id = $1
        ORDER BY ca.author_order, a.id
    `, [caseId]);
    const tags = await db.query(`
        SELECT tc.taxonomy_code || '/' || tc.code || '/' || t.code AS code
        FROM ethical_cases_tags ct
        JOIN tags t ON t.id = ct.tag_id
        JOIN tag_categories tc ON tc.id = t.category_id
        WHERE ct.case_id = $1
        ORDER BY 1
    `, [caseId]);
    const videos = await db.query(
        "SELECT youtube_video_id FROM ethical_case_videos WHERE case_id = $1 ORDER BY position",
        [caseId]);
    const documents = await db.query(`
        SELECT kind, product, external_id AS "externalId", resource_key AS "resourceKey"
        FROM ethical_case_documents
        WHERE case_id = $1
        ORDER BY position
    `, [caseId]);
    const renderJobs = await db.query(`
        SELECT status, source_path AS "sourcePath", source_sha256 AS "sourceSha256",
               source_byte_count::integer AS "sourceByteCount", metadata->>'reason' AS reason
        FROM pdf_render_jobs
        WHERE owner_type = 'case' AND owner_id = $1
        ORDER BY id
    `, [caseId]);
    const directory = path.join(db.uploadsRoot, "cases", String(caseId));
    const files = fs.existsSync(directory)
        ? fs.readdirSync(directory, { recursive: true }).map(String).sort()
        : [];
    return {
        row:     {
            ...row.row,
            author_email: viewEmail(row.row.author_email),
            created_at:   iso(row.created_at),
            updated_at:   iso(row.updated_at),
        },
        authors: authors.map(author => ({
            firstname: author.firstname,
            lastname:  author.lastname,
            email:     viewEmail(author.email),
            linked:    author.user_id === null ? null : (author.user_id === creator ? "owner" : "other"),
            order:     author.order,
            primary:   author.primary,
        })),
        tags:      tags.map(tag => tag.code),
        videos:    videos.map(video => video.youtube_video_id),
        documents,
        pdfSha256: fileSha256(db, row.row.pdf_path),
        files,
        renderJobs,
    };
}

/**
 * Everything an installation holds of one design, by UUID: every column of
 * the row (its creation time as an instant), the UUID of its case and its
 * tags by code. Null when there is no such design.
 */
export async function designView(db, designUuid) {
    const [row] = await db.query(`
        SELECT to_jsonb(d) - 'created_at' AS row, d.created_at, c.case_uuid::text AS case_uuid
        FROM designs d
        LEFT JOIN ethical_cases c ON c.id = d.case_id
        WHERE d.design_uuid = $1::uuid
    `, [designUuid]);
    if (!row) {
        return null;
    }
    const tags = await db.query(`
        SELECT tc.taxonomy_code || '/' || tc.code || '/' || t.code AS code
        FROM designs_tags dt
        JOIN tags t ON t.id = dt.tag_id
        JOIN tag_categories tc ON tc.id = t.category_id
        WHERE dt.design_id = $1
        ORDER BY 1
    `, [row.row.id]);
    return {
        row:      { ...row.row, created_at: iso(row.created_at) },
        caseUuid: row.case_uuid,
        tags:     tags.map(tag => tag.code),
    };
}

// Each table an import writes, with the rows of the teacher's materials.
const FINGERPRINT_TABLES = [
    ["ethical_cases", "SELECT c FROM ethical_cases c WHERE c.creator = $1"],
    ["ethical_cases_authors", `
        SELECT ca FROM ethical_cases_authors ca
        JOIN ethical_cases c ON c.id = ca.case_id WHERE c.creator = $1`],
    ["ethical_case_author", `
        SELECT a FROM ethical_case_author a
        WHERE a.id IN (SELECT ca.author_id FROM ethical_cases_authors ca
                       JOIN ethical_cases c ON c.id = ca.case_id WHERE c.creator = $1)`],
    ["ethical_cases_tags", `
        SELECT ct FROM ethical_cases_tags ct
        JOIN ethical_cases c ON c.id = ct.case_id WHERE c.creator = $1`],
    ["ethical_case_videos", `
        SELECT v FROM ethical_case_videos v
        JOIN ethical_cases c ON c.id = v.case_id WHERE c.creator = $1`],
    ["ethical_case_documents", `
        SELECT d FROM ethical_case_documents d
        JOIN ethical_cases c ON c.id = d.case_id WHERE c.creator = $1`],
    ["pdf_render_jobs", `
        SELECT j FROM pdf_render_jobs j
        JOIN ethical_cases c ON c.id = j.owner_id AND j.owner_type = 'case' WHERE c.creator = $1`],
    ["designs", "SELECT d FROM designs d WHERE d.creator = $1"],
    ["designs_tags", `
        SELECT dt FROM designs_tags dt
        JOIN designs d ON d.id = dt.design_id WHERE d.creator = $1`],
];

/**
 * The md5 of every row of the teacher's materials in each table an import
 * writes, the number of rows of each of those tables in the whole
 * installation, and the SHA-256 of every file under the uploads root: two
 * equal fingerprints mean that nothing was written in between.
 */
export async function fingerprint(db, teacher) {
    const tables = {};
    for (const [table, sql] of FINGERPRINT_TABLES) {
        const [{ md5, rows }] = await db.query(`
            SELECT md5(COALESCE(string_agg(t::text, E'\\n' ORDER BY t::text), '')) AS md5,
                   count(*)::integer AS rows
            FROM (${sql}) AS item (t)
        `, [teacher.id]);
        const [{ total }] = await db.query(`SELECT count(*)::integer AS total FROM ${table}`);
        tables[table] = { md5, rows, total };
    }
    const files = fs.readdirSync(db.uploadsRoot, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => path.join(entry.parentPath, entry.name))
        .sort()
        .map(file => [path.relative(db.uploadsRoot, file), sha256(fs.readFileSync(file))]);
    return { tables, files };
}
