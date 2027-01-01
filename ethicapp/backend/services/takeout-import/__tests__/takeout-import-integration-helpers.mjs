// Shared helpers of the takeout import integration suites (#1463, #1464):
// the database pool, teachers, imports being processed, the example tags, a
// package writer built on the takeout export's own assembly, and the
// pipeline with the real case and design importers. This file is a test
// helper, not a test: its name does not end in .integration-test.mjs.
/* global AbortController */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import pg from "pg";

import { GENERIC_ACTIVITY_FORMAT } from "../../takeout/activity-exporter.js";
import { packageDesignDocument } from "../../takeout/content-designs.js";
import { createTakeoutPackageBuilder } from "../../takeout/takeout-package-builder.js";
import { caseImportStatements } from "../case-import-statements.js";
import { createCaseImporter } from "../case-importer.js";
import { designImportStatements } from "../design-import-statements.js";
import { createDesignImporter } from "../design-importer.js";
import { createImportPipeline } from "../import-pipeline.js";
import { takeoutImportPackagePath } from "../import-paths.js";
import { BASE_URL, example, pdfBytes } from "./takeout-import-fixtures.mjs";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;

export const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

let pool = null;

export function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 6 });
    return pool;
}

export async function closePool() {
    await pool?.end();
    pool = null;
}

export const query = async (sql, params = []) => (await getPool().query(sql, params)).rows;

export const silentLogger = { info() {}, warn() {}, error() {} };

// A teacher whose account names differ from the package's author names
// (Ana Rojas), so that the tests tell which one an author entry took.
export async function createTeacher({ firstname = "Beatriz", lastname = "Bravo" } = {}) {
    const [row] = await query(
        `INSERT INTO users (name, firstname, lastname, mail, role)
         VALUES ($1, $2, $3, $4, 'P')
         RETURNING id`,
        [`${firstname} ${lastname}`, firstname, lastname, `it-takeout-import-${randomUUID()}@integration.test`]
    );
    return Number(row.id);
}

// An import being processed, as the processor leaves it once claimed; the
// importers store each item's outcome in its row.
export async function startImport(userId, importId = randomUUID()) {
    await query(
        `INSERT INTO takeout_imports (id, user_id, status, file_path, size_bytes, stage)
         VALUES ($1, $2, 'processing', $3, 1, 'validating')`,
        [importId, userId, takeoutImportPackagePath(userId, importId)]
    );
    return importId;
}

export async function finishImport(importId) {
    await query(
        `UPDATE takeout_imports
         SET status = 'completed', finished_at = now(), file_path = NULL
         WHERE id = $1`,
        [importId]
    );
}

export async function storedOutcomes(importId) {
    const [row] = await query("SELECT item_outcomes FROM takeout_imports WHERE id = $1", [importId]);
    return row.item_outcomes;
}

async function ensureTag(categoryCode, tagCode, { cases, designs }) {
    await query(`
        INSERT INTO tag_taxonomies (code, version) VALUES ('ethicapp_default', '1.0.0')
        ON CONFLICT (code) DO NOTHING
    `);
    await query(`
        INSERT INTO tag_categories (taxonomy_code, code, usable_for_cases, usable_for_designs)
        VALUES ('ethicapp_default', $1, $2, $3)
        ON CONFLICT (taxonomy_code, code) DO NOTHING
    `, [categoryCode, cases, designs]);
    await query(`
        INSERT INTO tags (category_id, code, usable_for_cases, usable_for_designs)
        SELECT id, $2, $3, $4
        FROM tag_categories
        WHERE taxonomy_code = 'ethicapp_default' AND code = $1
        ON CONFLICT DO NOTHING
    `, [categoryCode, tagCode, cases, designs]);
    const [row] = await query(`
        SELECT t.id
        FROM tags t
        JOIN tag_categories tc ON tc.id = t.category_id
        WHERE tc.taxonomy_code = 'ethicapp_default' AND tc.code = $1 AND t.code = $2
    `, [categoryCode, tagCode]);
    return Number(row.id);
}

// The tag of the canonical case envelope, usable for cases.
export function ensureExampleTag() {
    return ensureTag("professional_ethics", "engineering_ethics", { cases: true, designs: true });
}

// The tag of the canonical design envelopes, usable for designs only.
export function ensureExampleDesignTag() {
    return ensureTag("interaction", "small_group_discussion", { cases: false, designs: true });
}

export function makeRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-it-takeout-import-"));
}

/**
 * The pipeline with the real importers and statements, unless replaced.
 * @param {string} uploadsRoot
 * @param {Object} [options]
 * @param {Function} [options.statements] - The case statements.
 * @param {Function} [options.designStatements]
 * @param {string[]} [options.registered] - The registered AI service ids.
 */
export function makePipeline(uploadsRoot, {
    statements = caseImportStatements,
    designStatements = designImportStatements,
    registered = ["it-registered-service"],
} = {}) {
    return createImportPipeline({
        caseImporter: createCaseImporter({
            getPool: async () => getPool(),
            uploadsRoot,
            statements,
            logger:  silentLogger,
        }),
        designImporter: createDesignImporter({
            getPool:              async () => getPool(),
            registeredServiceIds: async () => registered,
            statements:           designStatements,
            logger:               silentLogger,
        }),
        maxPackageBytes: () => 100 * 1024 * 1024,
    });
}

// Runs the pipeline for an import: a new one unless `importId` names one
// still being processed (a re-run after its lease ended). The import is
// finished once the run succeeds, unless `finish` is false. `stillThere`
// answers each progress report, as the processor's store does.
export async function runPipeline(runImport, {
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

// The entries and manifest result of one design: the canonical v2 envelope
// with `changes`, and `document` as the package holds it.
function designEntries({ designUuid, document, changes = {}, storedFormat, upgradeWarnings = [] }) {
    const envelope = {
        ...example("takeout-design-envelope-v2/design-with-own-case.json"),
        designUuid,
        title:    document.title,
        document: `designs/${designUuid}/design.json`,
        ...changes,
    };
    const packaged = packageDesignDocument(document);
    return {
        entries: [
            { path:      `designs/${designUuid}/envelope.json`, kind:      "design_envelope",
                mediaType: "application/json", document:  envelope },
            { path: envelope.document, kind: "design_document", mediaType: "application/json", document },
        ],
        design: {
            designUuid,
            title:              document.title,
            exported:           true,
            document:           envelope.document,
            storedFormat:       storedFormat ?? "ethicapp-design/v2",
            upgradeWarnings,
            complete:           packaged.complete,
            completenessErrors: packaged.completenessErrors,
        },
    };
}

/**
 * Writes an ethicapp-takeout/v2 package with the export's assembly and fake
 * builders. Each case is the canonical case envelope with `changes`, with a
 * PDF unless `changes.files.pdf` is null. Each design is the canonical v2
 * design envelope (on the canonical case unless `changes.case` says
 * otherwise) with `changes` and its `document`. `leftOutDesigns` are
 * manifest results with `exported: false`. No activity.
 * @param {string} root - A temporary directory.
 * @param {{ cases?: Array<object>, designs?: Array<object>, leftOutDesigns?: Array<object> }} contents
 * @returns {Promise<string>} The package path.
 */
export async function writeTestPackage(root, { cases = [], designs = [], leftOutDesigns = [] }) {
    const caseEntries = [];
    for (const { caseUuid, changes = {} } of cases) {
        const directory = `cases/${caseUuid}`;
        const envelope = {
            ...example("takeout-case-envelope-v1/own-case.json"),
            caseUuid,
            files: { pdf: `${directory}/source/case.pdf`, representation: null, renderedPages: [] },
            ...changes,
        };
        caseEntries.push({ path:      `${directory}/envelope.json`, kind:      "case_envelope",
            mediaType: "application/json", document:  envelope });
        if (envelope.files.pdf) {
            const pdfFile = path.join(root, `${caseUuid}.pdf`);
            fs.writeFileSync(pdfFile, pdfBytes(2048));
            caseEntries.push({ path:       envelope.files.pdf, kind:       "case_pdf", mediaType:  "application/pdf",
                sourceFile: pdfFile });
        }
    }
    const builtDesigns = designs.map(designEntries);
    const outputPath = path.join(root, `package-${randomUUID()}.zip`);
    const build = createTakeoutPackageBuilder({
        baseUrl:     BASE_URL,
        dbQuery:     async () => [{ firstname: "Ana", lastname: "Rojas", name: "Ana Rojas" }],
        uploadsPath: root,
        logger:      silentLogger,
        builders:    {
            buildCaseEntries:   async () => ({ entries: caseEntries }),
            buildDesignEntries: async () => ({
                entries: builtDesigns.flatMap(built => built.entries),
                designs: [...builtDesigns.map(built => built.design), ...leftOutDesigns],
            }),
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
