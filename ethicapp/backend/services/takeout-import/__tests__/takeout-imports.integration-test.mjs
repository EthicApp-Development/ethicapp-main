// Integration tests for takeout imports (V62, #1461), against a real
// PostgreSQL database with migrations V1-V62 applied and a temporary uploads
// root: one import in progress per teacher, also under concurrent uploads;
// the checks of the table; progress that only moves forward and extends the
// lease; the processor completing and failing imports with a stub pipeline
// and deleting their packages; a lease that ends; the retention of finished
// rows; the rows deleted with their account; and the upload deletion queue
// accepting and checking an import's package path.
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. Each test uses accounts of its own and limits
// every processing to them.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import pg from "pg";

import { createTakeoutImportProcessor } from "../import-processor.js";
import { takeoutImportPackagePath } from "../import-paths.js";
import { TakeoutImportsStore } from "../import-store.js";
import { UploadDeletionRequestsStore } from "../../upload-deletion/upload-deletion-requests.store.js";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 8 });
    return pool;
}

const dbQuery = async (sql, params = []) => (await getPool().query(sql, params)).rows;

test.after(async () => {
    await pool?.end();
});

const silentLogger = { info() {}, warn() {}, error() {} };
const LEASE_MS = 10 * 60 * 1000;

async function insertTeacher() {
    const rows = await dbQuery(
        `INSERT INTO users (name, mail, role)
         VALUES ('IT teacher', $1, 'P')
         RETURNING id`,
        [`it-1461-${randomUUID()}@example.com`]
    );
    return Number(rows[0].id);
}

function makeRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-it-imports-"));
}

// An upload as the intake records it, with its package on disk under `root`.
async function upload(store, root, userId) {
    const id = randomUUID();
    const filePath = takeoutImportPackagePath(userId, id);
    if (root) {
        fs.mkdirSync(path.dirname(path.join(root, filePath)), { recursive: true });
        fs.writeFileSync(path.join(root, filePath), "package");
    }
    const result = await store.createUploaded({ id, userId, filePath, sizeBytes: 7 });
    return { ...result, id, filePath };
}

async function rowOf(id) {
    return (await dbQuery(
        `SELECT status, stage, processed_items, total_items, error_code, error_entry_path, summary,
                file_path, attempts, finished_at IS NOT NULL AS finished
         FROM takeout_imports
         WHERE id = $1`,
        [id]
    ))[0];
}

test("V62: a teacher has one import in progress, also when uploading concurrently", { skip: SKIP_REASON }, async () => {
    const store = new TakeoutImportsStore({ dbQuery });
    const teacher = await insertTeacher();

    const results = await Promise.all(Array.from({ length: 6 }, () => upload(store, null, teacher)));

    assert.equal(results.filter(result => result.created).length, 1);
    const created = results.find(result => result.created);
    for (const result of results.filter(candidate => !candidate.created)) {
        assert.equal(result.import.id, created.id);
    }
    assert.equal((await dbQuery("SELECT id FROM takeout_imports WHERE user_id = $1", [teacher])).length, 1);
    assert.equal((await store.findInProgressForUser(teacher)).id, created.id);
    assert.equal((await store.findLatestForUser(teacher)).status, "uploaded");

    // Once it ends, the teacher may upload again.
    await dbQuery(
        "UPDATE takeout_imports SET status = 'failed', error_code = 'X', finished_at = now() WHERE id = $1",
        [created.id]
    );
    const again = await upload(store, null, teacher);
    assert.equal(again.created, true);
});

test("V62: the partial unique index refuses a second import in progress", { skip: SKIP_REASON }, async () => {
    const teacher = await insertTeacher();
    const first = randomUUID();
    const second = randomUUID();
    await dbQuery(
        "INSERT INTO takeout_imports (id, user_id, file_path, size_bytes) VALUES ($1, $2, $3, 1)",
        [first, teacher, takeoutImportPackagePath(teacher, first)]
    );

    await assert.rejects(
        dbQuery(
            `INSERT INTO takeout_imports (id, user_id, status, file_path, size_bytes)
             VALUES ($1, $2, 'processing', $3, 1)`,
            [second, teacher, takeoutImportPackagePath(teacher, second)]
        ),
        error => error.code === "23505" && error.constraint === "takeout_imports_one_in_progress"
    );
});

test("V62: the checks refuse invalid statuses, paths, progress, codes and summaries", { skip: SKIP_REASON }, async () => {
    const teacher = await insertTeacher();
    const other = await insertTeacher();

    // Each case inserts one row with these columns over a valid failed
    // import, and breaks one check only.
    const cases = [
        [{ status: "'expired'", finished_at: "NULL" }, "takeout_imports_status_check"],
        [{ status: "'uploaded'", finished_at: "NULL" }, "takeout_imports_in_progress_file_check"],
        [{ file_path: "'takeouts/' || $2 || '/' || $1 || '.zip'" }, "takeout_imports_file_path_check"],
        [{ file_path: `'takeout-imports/${other}/' || $1 || '.zip'` }, "takeout_imports_file_path_check"],
        [{ file_path: "'takeout-imports/' || $2 || '/' || $1 || '.zip.partial'" }, "takeout_imports_file_path_check"],
        [{ size_bytes: "-1" }, "takeout_imports_size_bytes_check"],
        [{ stage: "'activities'" }, "takeout_imports_stage_check"],
        [{ processed_items: "3", total_items: "2" }, "takeout_imports_items_check"],
        [{ processed_items: "-1" }, "takeout_imports_items_check"],
        [{ error_code: "'Package too large'" }, "takeout_imports_error_code_check"],
        [{ error_entry_path: "E'cases/\\n.json'" }, "takeout_imports_error_entry_path_check"],
        [{ error_entry_path: "'cases/é.json'" }, "takeout_imports_error_entry_path_check"],
        [{ error_entry_path: "''" }, "takeout_imports_error_entry_path_check"],
        [{ status: "'completed'", error_code: "NULL", error_entry_path: "'manifest.json'" },
            "takeout_imports_error_entry_path_check"],
        [{ summary: "'[]'::jsonb" }, "takeout_imports_summary_check"],
        [{ error_code: "NULL" }, "takeout_imports_failed_check"],
        [{ status: "'completed'" }, "takeout_imports_completed_check"],
        [{ finished_at: "NULL" }, "takeout_imports_finished_check"],
        [{ status: "'processing'", file_path: "'takeout-imports/' || $2 || '/' || $1 || '.zip'" },
            "takeout_imports_finished_check"],
    ];
    const base = {
        status:           "'failed'",
        file_path:        "NULL",
        size_bytes:       "1",
        stage:            "NULL",
        processed_items:  "0",
        total_items:      "NULL",
        error_code:       "'IMPORT_FAILED'",
        error_entry_path: "NULL",
        summary:          "NULL",
        finished_at:      "now()",
    };
    for (const [overrides, constraint] of cases) {
        const columns = { ...base, ...overrides };
        await assert.rejects(
            dbQuery(
                `INSERT INTO takeout_imports (id, user_id, ${Object.keys(columns).join(", ")})
                 VALUES ($1::uuid, $2::integer, ${Object.values(columns).join(", ")})`,
                [randomUUID(), String(teacher)]
            ),
            error => error.constraint === constraint,
            `${JSON.stringify(overrides)} -> ${constraint}`
        );
    }

    // A valid failed import with an entry path and a partial summary.
    const valid = randomUUID();
    await dbQuery(
        `INSERT INTO takeout_imports (id, user_id, status, size_bytes, error_code, error_entry_path,
                                      summary, finished_at)
         VALUES ($1, $2, 'failed', 1, 'ENTRY_CHECKSUM_MISMATCH', 'cases/abc/case.pdf', '{"cases": []}', now())`,
        [valid, teacher]
    );
    // An unsafe path the reader refused is kept as it named it.
    await dbQuery(
        `INSERT INTO takeout_imports (id, user_id, status, size_bytes, error_code, error_entry_path, finished_at)
         VALUES ($1, $2, 'failed', 1, 'UNSAFE_ENTRY_PATH', '../a b\\c.json', now())`,
        [randomUUID(), teacher]
    );
});

test("V62: progress only moves forward, extends the lease, and stops once the import is gone", {
    skip: SKIP_REASON,
}, async () => {
    const store = new TakeoutImportsStore({ dbQuery });
    const teacher = await insertTeacher();
    const { id } = await upload(store, null, teacher);

    // Not claimed yet: nothing is written.
    assert.equal(await store.recordProgress(id, { stage: "cases" }, LEASE_MS), false);

    const [claimed] = await store.claimDue({ limit: 1, leaseMs: 1000, userId: teacher });
    assert.equal(claimed.status, "processing");

    const steps = [
        [{ stage: "validating" }, ["validating", 0, null]],
        [{ stage: "cases", processedItems: 0, totalItems: 5 }, ["cases", 0, 5]],
        [{ processedItems: 2 }, ["cases", 2, 5]],
        [{ stage: "validating", processedItems: 1, totalItems: 3 }, ["cases", 2, 5]],
        [{ stage: "designs", processedItems: 4 }, ["designs", 4, 5]],
        [{ processedItems: 9 }, ["designs", 5, 5]],
        [{ stage: "finishing", totalItems: 6 }, ["finishing", 5, 6]],
    ];
    for (const [progress, expected] of steps) {
        assert.equal(await store.recordProgress(id, progress, LEASE_MS), true);
        const row = await rowOf(id);
        assert.deepEqual([row.stage, row.processed_items, row.total_items], expected, JSON.stringify(progress));
    }
    const lease = (await dbQuery(
        "SELECT next_attempt_at - now() > interval '9 minutes' AS extended FROM takeout_imports WHERE id = $1",
        [id]
    ))[0];
    assert.equal(lease.extended, true);

    await dbQuery("DELETE FROM users WHERE id = $1", [teacher]);
    assert.equal(await store.recordProgress(id, { processedItems: 6 }, LEASE_MS), false);
    assert.equal(await rowOf(id), undefined);
});

test("V62: the processor completes and fails imports, deletes their packages, and runs an expired lease again", {
    skip: SKIP_REASON,
}, async () => {
    const store = new TakeoutImportsStore({ dbQuery });
    const root = makeRoot();
    try {
        const teacher = await insertTeacher();
        const outcomes = [
            async ({ reportProgress }) => {
                await reportProgress({ stage: "cases", processedItems: 1, totalItems: 2 });
                await reportProgress({ stage: "designs", processedItems: 2 });
                return { summary: { counts: { imported: 2 } } };
            },
            async () => {
                throw Object.assign(new Error("checksum"), {
                    code: "ENTRY_CHECKSUM_MISMATCH", entryPath: "cases/abc/case.pdf",
                });
            },
        ];
        let runs = 0;
        const processor = createTakeoutImportProcessor({
            store,
            uploadsRoot: root,
            logger:      silentLogger,
            runImport:   async job => outcomes[runs++](job),
        });

        const completed = await upload(store, root, teacher);
        assert.deepEqual(await processor.processDue({ userId: teacher }), { done: 1, retrying: 0, failed: 0 });
        assert.deepEqual(await rowOf(completed.id), {
            status:           "completed",
            stage:            "designs",
            processed_items:  2,
            total_items:      2,
            error_code:       null,
            error_entry_path: null,
            summary:          { counts: { imported: 2 } },
            file_path:        null,
            attempts:         1,
            finished:         true,
        });
        assert.equal(fs.existsSync(path.join(root, completed.filePath)), false);

        const failed = await upload(store, root, teacher);
        assert.deepEqual(await processor.processDue({ userId: teacher }), { done: 0, retrying: 0, failed: 1 });
        const failedRow = await rowOf(failed.id);
        assert.equal(failedRow.status, "failed");
        assert.equal(failedRow.error_code, "ENTRY_CHECKSUM_MISMATCH");
        assert.equal(failedRow.error_entry_path, "cases/abc/case.pdf");
        assert.equal(failedRow.file_path, null);
        assert.equal(fs.existsSync(path.join(root, failed.filePath)), false);

        // A claim whose process died: due again once its lease ends.
        const resumed = await upload(store, root, teacher);
        await store.claimDue({ limit: 1, leaseMs: LEASE_MS, userId: teacher });
        outcomes.push(async () => ({ summary: null }));
        assert.deepEqual(await processor.processDue({ userId: teacher }), { done: 0, retrying: 0, failed: 0 });
        await dbQuery("UPDATE takeout_imports SET next_attempt_at = now() - interval '1 second' WHERE id = $1", [
            resumed.id,
        ]);
        assert.deepEqual(await processor.processDue({ userId: teacher }), { done: 1, retrying: 0, failed: 0 });
        assert.equal((await rowOf(resumed.id)).status, "completed");
        assert.equal(runs, 3);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("V62: finished imports are deleted after the retention period, once their package is gone", {
    skip: SKIP_REASON,
}, async () => {
    const store = new TakeoutImportsStore({ dbQuery });
    const teacher = await insertTeacher();
    const insertFinished = async (age, { withFile = false } = {}) => {
        const id = randomUUID();
        await dbQuery(
            `INSERT INTO takeout_imports (id, user_id, status, file_path, size_bytes, finished_at, uploaded_at)
             VALUES ($1, $2, 'completed', $3, 1, now() - $4::interval, now() - $4::interval)`,
            [id, teacher, withFile ? takeoutImportPackagePath(teacher, id) : null, age]
        );
        return id;
    };
    const old = await insertFinished("31 days");
    const oldWithFile = await insertFinished("31 days", { withFile: true });
    const recent = await insertFinished("29 days");

    await store.deleteExpiredRecords();

    assert.equal(await rowOf(old), undefined);
    assert.ok(await rowOf(oldWithFile));
    assert.ok(await rowOf(recent));
    const finished = await store.listFinishedWithFile({ limit: 100 });
    assert.ok(finished.some(row => row.id === oldWithFile));
    await store.clearFilePath(oldWithFile);
    await store.deleteExpiredRecords();
    assert.equal(await rowOf(oldWithFile), undefined);
});

test("V62: deleting the account deletes its imports", { skip: SKIP_REASON }, async () => {
    const store = new TakeoutImportsStore({ dbQuery });
    const teacher = await insertTeacher();
    const { id } = await upload(store, null, teacher);

    await dbQuery("DELETE FROM users WHERE id = $1", [teacher]);

    assert.equal(await rowOf(id), undefined);
});

test("V62: the upload deletion queue accepts an import's package and keeps it while an import names it", {
    skip: SKIP_REASON,
}, async () => {
    const store = new TakeoutImportsStore({ dbQuery });
    const deletions = new UploadDeletionRequestsStore({ dbQuery });
    const teacher = await insertTeacher();
    const { filePath } = await upload(store, null, teacher);

    await dbQuery(
        "INSERT INTO upload_deletion_requests (user_id, path, recursive) VALUES ($1, $2, false)",
        [teacher, filePath]
    );
    assert.equal(await deletions.isStillReferenced({ path: filePath, recursive: false }), true);

    await dbQuery("DELETE FROM takeout_imports WHERE user_id = $1", [teacher]);
    assert.equal(await deletions.isStillReferenced({ path: filePath, recursive: false }), false);
});
