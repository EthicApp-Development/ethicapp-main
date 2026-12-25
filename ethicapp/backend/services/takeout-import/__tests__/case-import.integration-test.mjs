// Integration tests for the case import of a takeout package (#1463), against
// a real PostgreSQL database with migrations V1-V62 applied and a temporary
// uploads root. Packages are written by the takeout export's own assembly
// (or, for v1, its zip writer) and read by the package reader (#1462):
//
// - a case of a v1 and of a v2 package is imported with its row, authors,
//   tags, videos, documents and PDF, and its render is queued;
// - a second import of the same package reports every case as
//   already-present and changes nothing;
// - a case whose UUID belongs to another teacher becomes a copy with a UUID
//   derived from the import, and the import run again creates nothing;
// - an unknown tag is dropped and listed; a case without a PDF is imported
//   without one;
// - a case whose transaction fails is rolled back alone, its PDF deleted;
// - an anonymized teacher stops the import and nothing is written;
// - the processor completes an import and stores its summary.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. Each test uses accounts of its own.

/* global AbortController */
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

import { GENERIC_ACTIVITY_FORMAT } from "../../takeout/activity-exporter.js";
import { createTakeoutPackageBuilder } from "../../takeout/takeout-package-builder.js";
import { derivedItemUuid } from "../case-import-plan.js";
import { caseImportStatements } from "../case-import-statements.js";
import { CASE_IMPORT_ERROR_CODES, createCaseImporter } from "../case-importer.js";
import { createImportPipeline } from "../import-pipeline.js";
import { createTakeoutImportProcessor } from "../import-processor.js";
import { takeoutImportPackagePath } from "../import-paths.js";
import { TakeoutImportsStore } from "../import-store.js";
import {
    BASE_URL,
    CASE_UUID,
    example,
    pdfBytes,
    writeV1Package,
    writeV2Package,
} from "./takeout-import-fixtures.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 6 });
    return pool;
}

const query = async (sql, params = []) => (await getPool().query(sql, params)).rows;

test.after(async () => {
    await pool?.end();
});

const silentLogger = { info() {}, warn() {}, error() {} };

// A teacher whose account names differ from the package's author names
// (Ana Rojas), so that the tests tell which one an author entry took.
async function createTeacher({ firstname = "Beatriz", lastname = "Bravo" } = {}) {
    const [row] = await query(
        `INSERT INTO users (name, firstname, lastname, mail, role)
         VALUES ($1, $2, $3, $4, 'P')
         RETURNING id`,
        [`${firstname} ${lastname}`, firstname, lastname, `it-1463-${randomUUID()}@integration.test`]
    );
    return Number(row.id);
}

// An import being processed, as the processor leaves it once claimed; the
// case import stores each case's outcome in its row.
async function startImport(userId, importId = randomUUID()) {
    await query(
        `INSERT INTO takeout_imports (id, user_id, status, file_path, size_bytes, stage)
         VALUES ($1, $2, 'processing', $3, 1, 'validating')`,
        [importId, userId, takeoutImportPackagePath(userId, importId)]
    );
    return importId;
}

async function finishImport(importId) {
    await query(
        `UPDATE takeout_imports
         SET status = 'completed', finished_at = now(), file_path = NULL
         WHERE id = $1`,
        [importId]
    );
}

async function storedOutcomes(importId) {
    const [row] = await query("SELECT item_outcomes FROM takeout_imports WHERE id = $1", [importId]);
    return row.item_outcomes;
}

// The tag of the canonical case envelope, usable for cases.
async function ensureExampleTag() {
    await query(`
        INSERT INTO tag_taxonomies (code, version) VALUES ('ethicapp_default', '1.0.0')
        ON CONFLICT (code) DO NOTHING
    `);
    await query(`
        INSERT INTO tag_categories (taxonomy_code, code, usable_for_cases, usable_for_designs)
        VALUES ('ethicapp_default', 'professional_ethics', true, true)
        ON CONFLICT (taxonomy_code, code) DO NOTHING
    `);
    await query(`
        INSERT INTO tags (category_id, code, usable_for_cases, usable_for_designs)
        SELECT id, 'engineering_ethics', true, true
        FROM tag_categories
        WHERE taxonomy_code = 'ethicapp_default' AND code = 'professional_ethics'
        ON CONFLICT DO NOTHING
    `);
    const [row] = await query("SELECT id FROM tags WHERE code = 'engineering_ethics'");
    return Number(row.id);
}

// The fixtures' packages all hold CASE_UUID; each test starts without it.
async function forgetFixtureCase() {
    await query("DELETE FROM ethical_cases WHERE case_uuid = $1", [CASE_UUID]);
}

function makeRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-it-1463-"));
}

function makeImporter(uploadsRoot, { statements = caseImportStatements } = {}) {
    return createCaseImporter({
        getPool:     async () => getPool(),
        uploadsRoot,
        statements,
        logger:      silentLogger,
    });
}

function makePipeline(uploadsRoot, options) {
    return createImportPipeline({
        caseImporter:    makeImporter(uploadsRoot, options),
        maxPackageBytes: () => 100 * 1024 * 1024,
    });
}

// Runs the pipeline for an import: a new one unless `importId` names one
// still being processed (a re-run after its lease ended). The import is
// finished once the run succeeds, unless `finish` is false. `stillThere`
// answers each progress report, as the processor's store does.
async function runPipeline(runImport, {
    userId, packagePath, importId = null, finish = true, stillThere = () => true,
}) {
    const id = importId ?? await startImport(userId);
    const progress = [];
    const result = await runImport({
        importRequest:  { id, userId },
        packagePath,
        signal:         new AbortController().signal,
        reportProgress: async (report) => {
            progress.push(report);
            return stillThere(report);
        },
    });
    if (finish) {
        await finishImport(id);
    }
    return { ...result, progress, importId: id };
}

async function caseRow(uuid) {
    const [row] = await query(`
        SELECT id, case_uuid, title, creator, visibility, pdf_path, license_code, attribution_text,
               original_case_id, imported_from_case_id, source_case_title, source_case_author,
               source_case_license_code, rights_status, license_notes, permission_statement,
               commercial_source, language_code, archived, author_firstname, author_lastname,
               author_email, to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS created_at
        FROM ethical_cases
        WHERE case_uuid = $1
    `, [uuid]);
    return row;
}

async function relatedRows(caseId) {
    const [authors, tags, videos, documents, renders] = await Promise.all([
        query(`
            SELECT a.author_firstname, a.author_lastname, a.author_email, ca.user_id,
                   ca.author_order, ca.is_primary
            FROM ethical_cases_authors ca
            JOIN ethical_case_author a ON a.id = ca.author_id
            WHERE ca.case_id = $1
            ORDER BY ca.author_order
        `, [caseId]),
        query("SELECT tag_id, assigned_by FROM ethical_cases_tags WHERE case_id = $1", [caseId]),
        query(`SELECT position, youtube_video_id FROM ethical_case_videos
               WHERE case_id = $1 ORDER BY position`, [caseId]),
        query(`SELECT position, kind, product, external_id, resource_key FROM ethical_case_documents
               WHERE case_id = $1 ORDER BY position`, [caseId]),
        query(`SELECT status, source_path, source_sha256, source_byte_count::integer, metadata
               FROM pdf_render_jobs WHERE owner_type = 'case' AND owner_id = $1`, [caseId]),
    ]);
    return { authors, tags, videos, documents, renders };
}

// A snapshot of everything an import may write for the given cases.
async function snapshot(uuids) {
    const cases = [];
    for (const uuid of uuids) {
        const row = await caseRow(uuid);
        cases.push(row ? { row, related: await relatedRows(row.id) } : null);
    }
    const [{ count: authorCount }] = await query("SELECT count(*)::integer AS count FROM ethical_case_author");
    return { cases, authorCount };
}

function sha256(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

// Checks the canonical case envelope's case, imported for `teacherId` under
// `uuid`, against every column and related row.
async function assertImportedExampleCase({ uuid, teacherId, tagId, root, importId }) {
    const row = await caseRow(uuid);
    const [teacher] = await query("SELECT mail FROM users WHERE id = $1", [teacherId]);
    assert.ok(row, "the case exists");
    assert.deepEqual({ ...row, id: undefined }, {
        id:                       undefined,
        case_uuid:                uuid,
        title:                    "El caso del puente",
        creator:                  teacherId,
        visibility:               "private",
        pdf_path:                 `/uploads/cases/${row.id}/case.pdf`,
        license_code:             "CC-BY-NC-SA-4.0",
        attribution_text:         "Adaptado de un caso de la Universidad de los Andes.",
        original_case_id:         null,
        imported_from_case_id:    null,
        source_case_title:        "The bridge case",
        source_case_author:       "Carla Méndez",
        source_case_license_code: "CC-BY-SA-4.0",
        rights_status:            "open_license",
        license_notes:            null,
        permission_statement:     null,
        commercial_source:        null,
        language_code:            "es_CL",
        archived:                 false,
        author_firstname:         "Beatriz",
        author_lastname:          "Bravo",
        author_email:             teacher.mail,
        created_at:               "2026-03-02T14:05:00",
    });

    const related = await relatedRows(row.id);
    assert.equal(related.authors.length, 2);
    assert.deepEqual(related.authors[0], {
        author_firstname: "Beatriz", author_lastname: "Bravo", author_email: teacher.mail,
        user_id: teacherId, author_order: 1, is_primary: true,
    });
    assert.deepEqual({ ...related.authors[1], author_email: undefined }, {
        author_firstname: "Pedro", author_lastname: "Soto", author_email: undefined,
        user_id: null, author_order: 2, is_primary: false,
    });
    assert.match(related.authors[1].author_email, /^takeout-author-\d+@imported\.invalid$/);
    assert.deepEqual(related.tags, [{ tag_id: tagId, assigned_by: teacherId }]);
    assert.deepEqual(related.videos, [{ position: 1, youtube_video_id: "dQw4w9WgXcQ" }]);
    assert.deepEqual(related.documents, [
        { position: 1, kind: "drive_file", product: "document",
            external_id: "1AbCdEfGhIjKlMnOpQrStUvWxYz012345", resource_key: null },
        { position: 2, kind: "published", product: "spreadsheets",
            external_id: "2PACX-1vAbCdEfGhIjKlMnOpQrStUvWxYz", resource_key: null },
    ]);

    const pdfFile = path.join(root, "cases", String(row.id), "case.pdf");
    const pdf = fs.readFileSync(pdfFile);
    assert.ok(pdf.subarray(0, 5).equals(Buffer.from("%PDF-")));
    assert.deepEqual(related.renders, [{
        status:            "pending",
        source_path:       `/uploads/cases/${row.id}/case.pdf`,
        source_sha256:     sha256(pdf),
        source_byte_count: pdf.length,
        metadata:          { reason: "takeout_import", caseUuid: uuid, importId },
    }]);
    // The package's representation and pages are not imported.
    assert.deepEqual(fs.readdirSync(path.dirname(pdfFile)), ["case.pdf"]);
    return row;
}

// A v2 package of the given cases, written by the export's assembly with
// fake builders: each case is the canonical envelope with `changes`, with a
// PDF unless `changes.files.pdf` is null; no design, no activity.
async function writeCasesPackage(root, cases) {
    const entries = [];
    for (const { caseUuid, changes = {} } of cases) {
        const directory = `cases/${caseUuid}`;
        const envelope = {
            ...example("takeout-case-envelope-v1/own-case.json"),
            caseUuid,
            files: { pdf: `${directory}/source/case.pdf`, representation: null, renderedPages: [] },
            ...changes,
        };
        entries.push({ path: `${directory}/envelope.json`, kind: "case_envelope",
            mediaType: "application/json", document: envelope });
        if (envelope.files.pdf) {
            const pdfFile = path.join(root, `${caseUuid}.pdf`);
            fs.writeFileSync(pdfFile, pdfBytes(2048));
            entries.push({ path: envelope.files.pdf, kind: "case_pdf", mediaType: "application/pdf",
                sourceFile: pdfFile });
        }
    }
    const outputPath = path.join(root, `cases-${randomUUID()}.zip`);
    const build = createTakeoutPackageBuilder({
        baseUrl:     BASE_URL,
        dbQuery:     async () => [{ firstname: "Ana", lastname: "Rojas", name: "Ana Rojas" }],
        uploadsPath: root,
        logger:      silentLogger,
        builders:    {
            buildCaseEntries:   async () => ({ entries }),
            buildDesignEntries: async () => ({ entries: [], designs: [] }),
        },
        activityExporter: {
            format:               GENERIC_ACTIVITY_FORMAT,
            schemaFile:           "takeout/ethicapp-activity-export-v2.schema.json",
            buildActivityEntries: async () => ({ entries: [] }),
        },
    });
    await build({ request: { id: randomUUID(), userId: 1 }, outputPath });
    return outputPath;
}

for (const [label, writePackage, format] of [
    ["v1", writeV1Package, "ethicapp-takeout/v1"],
    ["v2", writeV2Package, "ethicapp-takeout/v2"],
]) {
    test(`case import: imports the case of a ${label} package with all its fields, rows and PDF`, {
        skip: SKIP_REASON,
    }, async () => {
        await forgetFixtureCase();
        const tagId = await ensureExampleTag();
        const teacherId = await createTeacher();
        const root = makeRoot();
        const packagePath = await writePackage(fs.mkdtempSync(path.join(root, "package-")));
        const uploadsRoot = path.join(root, "uploads");

        const { summary, progress, importId } = await runPipeline(makePipeline(uploadsRoot),
            { userId: teacherId, packagePath });

        await assertImportedExampleCase({ uuid: CASE_UUID, teacherId, tagId, root: uploadsRoot, importId });
        assert.equal(summary.format, format);
        assert.deepEqual(summary.cases, [{
            sourceUuid: CASE_UUID, uuid: CASE_UUID, title: "El caso del puente",
            outcome: "imported", reasons: [], droppedTags: [],
        }]);
        assert.equal(summary.counts.cases, 1);
        assert.deepEqual(progress.at(-1), {
            stage: "finishing", processedItems: 1, totalItems: 1 + summary.counts.designs,
        });
        fs.rmSync(root, { recursive: true, force: true });
    });
}

test("case import: a second import of the same package finds every case already present", {
    skip: SKIP_REASON,
}, async () => {
    await forgetFixtureCase();
    await ensureExampleTag();
    const teacherId = await createTeacher();
    const root = makeRoot();
    const uploadsRoot = path.join(root, "uploads");
    const otherUuid = randomUUID();
    const packagePath = await writeCasesPackage(root, [
        { caseUuid: CASE_UUID },
        { caseUuid: otherUuid, changes: { title: "Otro caso", archived: true } },
    ]);
    const runImport = makePipeline(uploadsRoot);

    await runPipeline(runImport, { userId: teacherId, packagePath });
    await query("UPDATE ethical_cases SET title = 'Edited after the import' WHERE case_uuid = $1",
        [otherUuid]);
    const before = await snapshot([CASE_UUID, otherUuid]);
    const second = await runPipeline(runImport, { userId: teacherId, packagePath });

    assert.deepEqual(await snapshot([CASE_UUID, otherUuid]), before);
    assert.equal(before.cases[1].row.title, "Edited after the import");
    assert.equal(before.cases[1].row.archived, true);
    assert.deepEqual(second.summary.cases.map(entry => [entry.sourceUuid, entry.uuid, entry.outcome]), [
        [CASE_UUID, CASE_UUID, "already-present"],
        [otherUuid, otherUuid, "already-present"],
    ]);
    fs.rmSync(root, { recursive: true, force: true });
});

test("case import: another teacher's UUID becomes a copy under a UUID derived from the teacher, once", {
    skip: SKIP_REASON,
}, async () => {
    await forgetFixtureCase();
    const tagId = await ensureExampleTag();
    const owner = await createTeacher({ firstname: "Olga", lastname: "Owner" });
    const teacherId = await createTeacher();
    const root = makeRoot();
    const uploadsRoot = path.join(root, "uploads");
    const packagePath = await writeV2Package(fs.mkdtempSync(path.join(root, "package-")));
    const runImport = makePipeline(uploadsRoot);

    await runPipeline(runImport, { userId: owner, packagePath });
    const ownersCase = await snapshot([CASE_UUID]);
    const first = await runPipeline(runImport, { userId: teacherId, packagePath, finish: false });
    const copyUuid = derivedItemUuid({ userId: teacherId, kind: "case", sourceUuid: CASE_UUID });
    const afterFirst = await snapshot([CASE_UUID, copyUuid]);
    // The lease ended: the same import runs again from the start.
    const again = await runPipeline(runImport, { userId: teacherId, packagePath, importId: first.importId });
    const afterAgain = await snapshot([CASE_UUID, copyUuid]);
    // A later import of the same package by the same teacher.
    const later = await runPipeline(runImport, { userId: teacherId, packagePath });

    assert.deepEqual(first.summary.cases.map(entry => [entry.uuid, entry.outcome]),
        [[copyUuid, "imported-as-copy"]]);
    await assertImportedExampleCase({
        uuid: copyUuid, teacherId, tagId, root: uploadsRoot, importId: first.importId,
    });
    assert.deepEqual(afterFirst.cases[0], ownersCase.cases[0]);
    assert.deepEqual(again.summary, first.summary);
    assert.deepEqual(afterAgain, afterFirst);
    assert.deepEqual(later.summary.cases.map(entry => [entry.uuid, entry.outcome]),
        [[copyUuid, "already-present"]]);
    assert.deepEqual(await snapshot([CASE_UUID, copyUuid]), afterFirst);
    const [{ count }] = await query(
        "SELECT count(*)::integer AS count FROM ethical_cases WHERE creator = $1", [teacherId]);
    assert.equal(count, 1);
    fs.rmSync(root, { recursive: true, force: true });
});

test("case import: a re-run after an interruption records the summary of an uninterrupted run", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const root = makeRoot();
    const uploadsRoot = path.join(root, "uploads");
    const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
    const unknownTag = {
        taxonomyCode: "ethicapp_default", taxonomyVersion: "1.0.0",
        categoryCode: "professional_ethics", tagCode: "it_1463_rerun_missing",
    };
    const packagePath = await writeCasesPackage(root, [
        { caseUuid: first, changes: {
            tags:  [...example("takeout-case-envelope-v1/own-case.json").tags, unknownTag],
            files: { pdf: null, representation: null, renderedPages: [] },
        } },
        { caseUuid: second },
        { caseUuid: third },
    ]);
    const runImport = makePipeline(uploadsRoot);

    // An uninterrupted run, whose cases are then deleted to free the UUIDs.
    const reference = await runPipeline(runImport, { userId: await createTeacher(), packagePath });
    await query("DELETE FROM ethical_cases WHERE case_uuid = ANY($1::uuid[])", [[first, second, third]]);

    const teacherId = await createTeacher();
    const [{ count: authorsBefore }] = await query(
        "SELECT count(*)::integer AS count FROM ethical_case_author");
    // The process dies after the first case: its next progress report fails.
    const importId = await startImport(teacherId);
    await assert.rejects(runPipeline(runImport, {
        userId: teacherId, packagePath, importId, finish: false,
        stillThere: report => !(report.stage === "cases" && report.processedItems === 1),
    }), { code: CASE_IMPORT_ERROR_CODES.IMPORT_CANCELLED });
    assert.deepEqual(Object.keys(await storedOutcomes(importId)), [`case:${first}`]);
    const rerun = await runPipeline(runImport, { userId: teacherId, packagePath, importId, finish: false });

    assert.deepEqual(rerun.summary, reference.summary);
    assert.deepEqual(rerun.summary.cases.map(entry => [entry.outcome, entry.reasons]), [
        ["imported", ["pdf-missing", "tags-dropped"]],
        ["imported", []],
        ["imported", []],
    ]);
    assert.equal(rerun.summary.droppedTags.length, 1);
    assert.deepEqual(rerun.progress.at(-1), { stage: "finishing", processedItems: 3, totalItems: 3 });
    assert.deepEqual(Object.keys(await storedOutcomes(importId)).sort(),
        [`case:${first}`, `case:${second}`, `case:${third}`].sort());
    const cases = await query(
        "SELECT id FROM ethical_cases WHERE creator = $1 ORDER BY id", [teacherId]);
    assert.equal(cases.length, 3);
    for (const { id } of cases) {
        const related = await relatedRows(id);
        assert.equal(related.authors.length, 2);
        assert.equal(related.tags.length, 1);
        assert.equal(related.videos.length, 1);
        assert.equal(related.documents.length, 2);
    }
    const [{ count: authorsAfter }] = await query(
        "SELECT count(*)::integer AS count FROM ethical_case_author");
    // The teacher's own entry and one colleague entry per case.
    assert.equal(authorsAfter - authorsBefore, 4);
    fs.rmSync(root, { recursive: true, force: true });
});

test("case import: the teacher's own author entry comes from the account, and an existing one is kept", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const root = makeRoot();
    const uploadsRoot = path.join(root, "uploads");
    const runImport = makePipeline(uploadsRoot);
    const newEntryTeacher = await createTeacher({ firstname: "Nora", lastname: "Nueva" });
    const keptEntryTeacher = await createTeacher({ firstname: "Kevin", lastname: "Kept" });
    const [{ mail: keptMail }] = await query("SELECT mail FROM users WHERE id = $1", [keptEntryTeacher]);
    await query(
        `INSERT INTO ethical_case_author (author_firstname, author_lastname, author_email)
         VALUES ('Kev', 'Earlier', $1)`,
        [keptMail.toUpperCase()]
    );
    const [newCase, keptCase] = [randomUUID(), randomUUID()];

    await runPipeline(runImport, {
        userId: newEntryTeacher, packagePath: await writeCasesPackage(root, [{ caseUuid: newCase }]),
    });
    await runPipeline(runImport, {
        userId: keptEntryTeacher, packagePath: await writeCasesPackage(root, [{ caseUuid: keptCase }]),
    });

    const created = await caseRow(newCase);
    assert.deepEqual([created.author_firstname, created.author_lastname], ["Nora", "Nueva"]);
    assert.deepEqual((await relatedRows(created.id)).authors[0].author_firstname, "Nora");
    const kept = await caseRow(keptCase);
    assert.deepEqual([kept.author_firstname, kept.author_lastname], ["Kev", "Earlier"]);
    const [entry] = await query(
        "SELECT author_firstname, author_lastname, author_email FROM ethical_case_author WHERE LOWER(author_email) = LOWER($1)",
        [keptMail]
    );
    assert.deepEqual(entry, {
        author_firstname: "Kev", author_lastname: "Earlier", author_email: keptMail.toUpperCase(),
    });
    fs.rmSync(root, { recursive: true, force: true });
});

test("case import: drops an unknown tag and imports a case without a PDF", {
    skip: SKIP_REASON,
}, async () => {
    const tagId = await ensureExampleTag();
    const teacherId = await createTeacher();
    const root = makeRoot();
    const uploadsRoot = path.join(root, "uploads");
    const withTags = randomUUID();
    const withoutPdf = randomUUID();
    const unknownTag = {
        taxonomyCode: "ethicapp_default", taxonomyVersion: "2.0.0",
        categoryCode: "professional_ethics", tagCode: "it_1463_not_here",
    };
    const packagePath = await writeCasesPackage(root, [
        { caseUuid: withTags, changes: {
            tags: [...example("takeout-case-envelope-v1/own-case.json").tags, unknownTag],
        } },
        { caseUuid: withoutPdf, changes: {
            files: { pdf: null, representation: null, renderedPages: [] },
        } },
    ]);

    const { summary } = await runPipeline(makePipeline(uploadsRoot), { userId: teacherId, packagePath });

    const tagged = await caseRow(withTags);
    assert.deepEqual((await relatedRows(tagged.id)).tags, [{ tag_id: tagId, assigned_by: teacherId }]);
    const dropped = {
        taxonomyCode: "ethicapp_default", categoryCode: "professional_ethics",
        tagCode: "it_1463_not_here", reason: "tag-unknown",
    };
    assert.deepEqual(summary.cases[0].reasons, ["tags-dropped"]);
    assert.deepEqual(summary.cases[0].droppedTags, [dropped]);
    assert.deepEqual(summary.droppedTags, [dropped]);

    const noPdf = await caseRow(withoutPdf);
    assert.equal(noPdf.pdf_path, "");
    assert.equal(summary.cases[1].outcome, "imported");
    assert.deepEqual(summary.cases[1].reasons, ["pdf-missing"]);
    assert.deepEqual((await relatedRows(noPdf.id)).renders, []);
    assert.equal(fs.existsSync(path.join(uploadsRoot, "cases", String(noPdf.id))), false);
    fs.rmSync(root, { recursive: true, force: true });
});

test("case import: a failing case is rolled back alone, with its PDF, and the import goes on", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const teacherId = await createTeacher();
    const root = makeRoot();
    const uploadsRoot = path.join(root, "uploads");
    const [first, failing, last, badLicense] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const packagePath = await writeCasesPackage(root, [
        { caseUuid: first },
        { caseUuid: failing },
        { caseUuid: last },
        { caseUuid: badLicense, changes: { licenseCode: "IT-1463-LICENSE" } },
    ]);
    let failedCaseId = null;
    // The real statements, with the render of the second case refused by
    // the database: after its row, authors, tags, videos, documents and PDF.
    const statements = (client) => {
        const real = caseImportStatements(client);
        return {
            ...real,
            async queueRender(job) {
                if (job.metadata.caseUuid === failing) {
                    failedCaseId = job.caseId;
                    await client.query("SELECT 1 / 0");
                }
                return real.queueRender(job);
            },
        };
    };
    const [{ count: authorsBefore }] = await query(
        "SELECT count(*)::integer AS count FROM ethical_case_author");

    const { summary, importId } = await runPipeline(makePipeline(uploadsRoot, { statements }),
        { userId: teacherId, packagePath });

    assert.deepEqual(summary.cases.map(entry => [entry.sourceUuid, entry.outcome, entry.reasons]), [
        [first, "imported", []],
        [failing, "failed", ["write-failed"]],
        [last, "imported", []],
        [badLicense, "failed", ["license-unknown"]],
    ]);
    assert.ok(failedCaseId);
    const stored = await storedOutcomes(importId);
    assert.deepEqual(stored[`case:${failing}`], { entry: summary.cases[1], local: null });
    assert.deepEqual(stored[`case:${badLicense}`], { entry: summary.cases[3], local: null });
    assert.equal(await caseRow(failing), undefined);
    assert.equal(await caseRow(badLicense), undefined);
    assert.deepEqual(await relatedRows(failedCaseId),
        { authors: [], tags: [], videos: [], documents: [], renders: [] });
    assert.equal(fs.existsSync(path.join(uploadsRoot, "cases", String(failedCaseId))), false);
    assert.ok(await caseRow(first));
    assert.ok(await caseRow(last));
    // Only the two imported cases' colleague entries remain.
    const [{ count: authorsAfter }] = await query(
        "SELECT count(*)::integer AS count FROM ethical_case_author");
    assert.equal(authorsAfter - authorsBefore, 3);
    fs.rmSync(root, { recursive: true, force: true });
});

test("case import: an anonymized teacher stops the import and nothing is written", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const teacherId = await createTeacher();
    await query("UPDATE users SET anonymized_at = now() WHERE id = $1", [teacherId]);
    const root = makeRoot();
    const uploadsRoot = path.join(root, "uploads");
    const caseUuid = randomUUID();
    const packagePath = await writeCasesPackage(root, [{ caseUuid }]);

    await assert.rejects(runPipeline(makePipeline(uploadsRoot), { userId: teacherId, packagePath }),
        { code: CASE_IMPORT_ERROR_CODES.TEACHER_ACCOUNT_UNAVAILABLE });

    assert.equal(await caseRow(caseUuid), undefined);
    assert.equal(fs.existsSync(path.join(uploadsRoot, "cases")), false);
    fs.rmSync(root, { recursive: true, force: true });
});

test("case import: waits for forgetting to commit, then writes nothing", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const teacherId = await createTeacher();
    const root = makeRoot();
    const uploadsRoot = path.join(root, "uploads");
    const caseUuid = randomUUID();
    const packagePath = await writeCasesPackage(root, [{ caseUuid }]);
    const importId = await startImport(teacherId);
    // Forgetting holds the account FOR UPDATE until it commits, and deletes
    // the account's imports.
    const forgetting = await getPool().connect();
    await forgetting.query("BEGIN");
    await forgetting.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [teacherId]);

    const running = runPipeline(makePipeline(uploadsRoot), { userId: teacherId, packagePath, importId });
    const outcome = running.then(() => "resolved", error => error);
    await delay(300);
    await forgetting.query("UPDATE users SET anonymized_at = now() WHERE id = $1", [teacherId]);
    await forgetting.query("DELETE FROM takeout_imports WHERE user_id = $1", [teacherId]);
    await forgetting.query("COMMIT");
    forgetting.release();

    assert.equal((await outcome).code, CASE_IMPORT_ERROR_CODES.TEACHER_ACCOUNT_UNAVAILABLE);
    assert.equal(await caseRow(caseUuid), undefined);
    fs.rmSync(root, { recursive: true, force: true });
});

test("case import: the processor completes an import and stores its summary", {
    skip: SKIP_REASON,
}, async () => {
    await ensureExampleTag();
    const teacherId = await createTeacher();
    const root = makeRoot();
    const caseUuid = randomUUID();
    const store = new TakeoutImportsStore({ dbQuery: query });
    const id = randomUUID();
    const filePath = takeoutImportPackagePath(teacherId, id);
    fs.mkdirSync(path.dirname(path.join(root, filePath)), { recursive: true });
    const built = await writeCasesPackage(fs.mkdtempSync(path.join(root, "build-")), [{ caseUuid }]);
    fs.renameSync(built, path.join(root, filePath));
    const sizeBytes = fs.statSync(path.join(root, filePath)).size;
    await store.createUploaded({ id, userId: teacherId, filePath, sizeBytes });
    const processor = createTakeoutImportProcessor({
        store,
        runImport:   makePipeline(root),
        uploadsRoot: root,
        logger:      silentLogger,
    });

    assert.deepEqual(await processor.processDue({ userId: teacherId }),
        { done: 1, retrying: 0, failed: 0 });

    const [row] = await query(
        `SELECT status, stage, processed_items, total_items, summary, file_path
         FROM takeout_imports
         WHERE id = $1`,
        [id]
    );
    assert.equal(row.status, "completed");
    assert.equal(row.stage, "finishing");
    assert.equal(row.processed_items, 1);
    assert.equal(row.total_items, 1);
    assert.equal(row.file_path, null);
    assert.deepEqual(row.summary.cases.map(entry => [entry.sourceUuid, entry.outcome]),
        [[caseUuid, "imported"]]);
    assert.ok(await caseRow(caseUuid));
    fs.rmSync(root, { recursive: true, force: true });
});
