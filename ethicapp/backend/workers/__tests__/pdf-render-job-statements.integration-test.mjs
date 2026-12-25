// Integration tests for the PDF render job statements (#877), against a real
// PostgreSQL database with the migrations applied: a job flagged while a
// worker renders it (the management console erased the case's author email)
// is queued again when the worker completes it, even when the flag is
// committed while the completion waits for the row. The completion records
// the digest of the PDF rendered on the row (#1317). A PDF queued again
// while a worker renders the previous one is left pending by that render's
// completion or failure, and the next claim renders it (#1454).
//
// Run with `npm run test:integration`, setting ETHICAPP_INTEGRATION_DATABASE_URL
// to a disposable database. The tests insert users, cases and jobs of their
// own; claims take the oldest due job, so each test makes its job the oldest.

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import pg from "pg";

import {
    CLAIM_NEXT_JOB_SQL,
    CLAIM_TOKEN_KEY,
    ENQUEUE_CASE_JOB_SQL,
    MARK_JOB_COMPLETED_SQL,
    MARK_JOB_FAILED_SQL,
    RERENDER_REQUESTED_KEY,
    completionParams,
    failureParams,
} from "../pdf-render-job-statements.js";

const DATABASE_URL = process.env.ETHICAPP_INTEGRATION_DATABASE_URL;
const SKIP_REASON = DATABASE_URL
    ? false
    : "ETHICAPP_INTEGRATION_DATABASE_URL is not set; integration tests skipped.";

// What the console sets on a job a worker is processing
// (RERENDER_ERASED_AUTHOR_EMAIL_SQL in management-console/backend/helpers/teacher-materials-helper.js).
const FLAG_SQL = `
    UPDATE pdf_render_jobs
    SET metadata = metadata || '{"reason": "author_email_erased", "${RERENDER_REQUESTED_KEY}": true}'::jsonb
    WHERE id = $1 AND status = 'processing'
`;

let pool = null;

function getPool() {
    pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 6 });
    return pool;
}

async function query(sql, params = []) {
    return (await getPool().query(sql, params)).rows;
}

test.after(async () => {
    await pool?.end();
});

async function claimNext(client = getPool()) {
    return (await client.query(CLAIM_NEXT_JOB_SQL)).rows[0] ?? null;
}

// A case with a job a worker is processing: queued, then claimed once, as
// the claimed row the worker holds. Its source digest is null unless given,
// as on the rows the console queues again.
async function insertProcessingJob({
    sourceSha256 = null,
    sourceByteCount = null,
    attemptCount = 0,
} = {}) {
    const suffix = randomUUID();
    const [user] = await query(
        "INSERT INTO users (name, mail, role) VALUES ('Render teacher', $1, 'P') RETURNING id;",
        [`${suffix}@integration.test`]
    );
    const [caseRow] = await query(`
        INSERT INTO ethical_cases (title, author_firstname, author_lastname, author_email, pdf_path, creator)
        VALUES ($1, 'Tom', 'Teacher', $2, 'pending', $3)
        RETURNING id;
    `, [`Case ${suffix}`, `${suffix}@integration.test`, user.id]);
    const [job] = await query(`
        INSERT INTO pdf_render_jobs (
            owner_type, owner_id, source_path, source_sha256, source_byte_count,
            status, attempt_count, requested_at
        )
        VALUES ('case', $1, $2, $3, $4, 'pending', $5, '2000-01-01T00:00:00Z')
        RETURNING id;
    `, [caseRow.id, `/uploads/cases/${caseRow.id}/case.pdf`, sourceSha256, sourceByteCount, attemptCount]);
    const claimed = await claimNext();
    assert.equal(Number(claimed?.id), Number(job.id), "The test's job is the oldest due job.");
    return claimed;
}

async function jobState(jobId) {
    const [row] = await query(
        `SELECT status, attempt_count, started_at, completed_at, page_count, manifest_path,
                error_message, metadata, source_sha256, source_byte_count
         FROM pdf_render_jobs WHERE id = $1;`,
        [jobId]
    );
    return row;
}

const RENDERED_SHA256 = "a".repeat(64);
const RENDERED_BYTE_COUNT = 4096;

// The worker's completion of the claimed row `job`, with the parameters the
// worker passes.
function complete(job, client = getPool(), {
    sha256 = RENDERED_SHA256,
    byteCount = RENDERED_BYTE_COUNT,
} = {}) {
    return client.query(MARK_JOB_COMPLETED_SQL, completionParams(job, {
        pageCount:    3,
        manifestPath: `/uploads/cases/${job.owner_id}/representation.json`,
        metadata:     { renderer: { pageCount: 3 } },
        source:       { sha256, byteCount },
    }));
}

// The worker's handling of a failed render of the claimed row `job`.
function fail(job, client = getPool()) {
    return client.query(MARK_JOB_FAILED_SQL, failureParams(job, new Error("pdftoppm crashed.")));
}

// The case's teacher uploads another PDF: enqueueCasePdfRenderJob's statement.
const REPLACED_SHA256 = "d".repeat(64);
const REPLACED_BYTE_COUNT = 8192;

function enqueueReplacement(job, client = getPool()) {
    return client.query(ENQUEUE_CASE_JOB_SQL, [
        job.owner_id,
        `/uploads/cases/${job.owner_id}/replacement.pdf`,
        REPLACED_SHA256,
        REPLACED_BYTE_COUNT,
        JSON.stringify({ reason: "case_pdf_uploaded" }),
    ]);
}

async function waitUntilBlockedOnLock(pid) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const [row] = await query("SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1;", [pid]);
        if (row?.wait_event_type === "Lock") {
            return;
        }
        await delay(50);
    }
    throw new Error(`Backend ${pid} never waited on a lock.`);
}

// Due and the oldest: the next test's claim would take it.
async function deleteJob(jobId) {
    await query("DELETE FROM pdf_render_jobs WHERE id = $1;", [jobId]);
}

test("a job completes as usual when nothing flagged it", { skip: SKIP_REASON }, async () => {
    const claimed = await insertProcessingJob();
    assert.match(claimed.metadata[CLAIM_TOKEN_KEY], /^[0-9a-f-]{36}$/);

    const { rows } = await complete(claimed);

    assert.deepEqual(rows, [{ status: "completed" }]);
    const job = await jobState(claimed.id);
    assert.equal(job.status, "completed");
    assert.ok(job.completed_at);
    assert.equal(job.page_count, 3);
    assert.equal(job.metadata[CLAIM_TOKEN_KEY], undefined);
});

test("a job flagged while it renders is queued again on completion, and the next render completes it", {
    skip: SKIP_REASON,
}, async () => {
    const claimed = await insertProcessingJob();
    await query(FLAG_SQL, [claimed.id]);

    assert.deepEqual((await complete(claimed)).rows, [{ status: "pending" }]);
    let job = await jobState(claimed.id);
    assert.equal(job.status, "pending");
    assert.equal(job.attempt_count, 0);
    assert.equal(job.started_at, null);
    assert.equal(job.completed_at, null);
    assert.equal(job.metadata[RERENDER_REQUESTED_KEY], undefined);
    assert.equal(job.metadata[CLAIM_TOKEN_KEY], undefined);
    assert.equal(job.metadata.reason, "author_email_erased");

    // The next claim takes it, and that render, which reads the case after
    // the change, completes it.
    const reclaimed = await claimNext();
    assert.equal(Number(reclaimed.id), Number(claimed.id));
    assert.equal(reclaimed.status, "processing");
    assert.deepEqual((await complete(reclaimed)).rows, [{ status: "completed" }]);
    job = await jobState(claimed.id);
    assert.equal(job.status, "completed");
});

test("a flag committed while the completion waits for the row still queues the job again", {
    skip: SKIP_REASON,
}, async () => {
    const claimed = await insertProcessingJob();

    // The console's forgetting transaction flags the job and has not
    // committed yet when the worker finishes.
    const forgetting = await getPool().connect();
    await forgetting.query("BEGIN");
    await forgetting.query(FLAG_SQL, [claimed.id]);

    const worker = await getPool().connect();
    const [{ pid }] = (await worker.query("SELECT pg_backend_pid() AS pid;")).rows;
    const completion = complete(claimed, worker).finally(() => worker.release());
    await waitUntilBlockedOnLock(pid);

    await forgetting.query("COMMIT");
    forgetting.release();

    assert.deepEqual((await completion).rows, [{ status: "pending" }]);
    assert.equal((await jobState(claimed.id)).status, "pending");
    await deleteJob(claimed.id);
});

test("claiming a job clears a flag left by a render that failed", { skip: SKIP_REASON }, async () => {
    const claimed = await insertProcessingJob();
    await query(FLAG_SQL, [claimed.id]);
    // The render failed with attempts left: pending again, flag kept. The
    // retry is made due now.
    assert.deepEqual((await fail(claimed)).rows, [{ status: "pending" }]);
    assert.equal((await jobState(claimed.id)).metadata[RERENDER_REQUESTED_KEY], true);
    await query("UPDATE pdf_render_jobs SET next_attempt_at = now() WHERE id = $1;", [claimed.id]);

    const reclaimed = await claimNext();

    assert.equal(Number(reclaimed.id), Number(claimed.id));
    assert.equal(reclaimed.metadata[RERENDER_REQUESTED_KEY], undefined);
    assert.deepEqual((await complete(reclaimed)).rows, [{ status: "completed" }]);
});

test("a failed render is retried later while attempts are left, and fails the job on the last one", {
    skip: SKIP_REASON,
}, async () => {
    const claimed = await insertProcessingJob();

    assert.deepEqual((await fail(claimed)).rows, [{ status: "pending" }]);
    let [job] = await query(
        `SELECT status, started_at, error_message, metadata, next_attempt_at > now() AS delayed
         FROM pdf_render_jobs WHERE id = $1;`,
        [claimed.id]
    );
    assert.equal(job.status, "pending");
    assert.equal(job.started_at, null);
    assert.equal(job.error_message, "pdftoppm crashed.");
    assert.equal(job.metadata.lastWorkerError.message, "pdftoppm crashed.");
    assert.equal(job.metadata[CLAIM_TOKEN_KEY], undefined);
    assert.equal(job.delayed, true);

    // The last attempt.
    await query("UPDATE pdf_render_jobs SET next_attempt_at = now(), attempt_count = 2 WHERE id = $1;", [claimed.id]);
    const lastClaim = await claimNext();
    assert.equal(Number(lastClaim.id), Number(claimed.id));
    assert.equal(lastClaim.attempt_count, 3);
    assert.deepEqual((await fail(lastClaim)).rows, [{ status: "failed" }]);
    job = await jobState(claimed.id);
    assert.equal(job.status, "failed");
    assert.ok(job.completed_at);
});

test("a completion records the rendered PDF's digest on a row that has none (#1317)", { skip: SKIP_REASON }, async () => {
    const claimed = await insertProcessingJob();

    assert.deepEqual((await complete(claimed)).rows, [{ status: "completed" }]);

    const job = await jobState(claimed.id);
    assert.equal(job.source_sha256, RENDERED_SHA256);
    assert.equal(Number(job.source_byte_count), RENDERED_BYTE_COUNT);
});

test("a completion replaces a digest that differs from the rendered PDF's", { skip: SKIP_REASON }, async () => {
    const claimed = await insertProcessingJob({ sourceSha256: "b".repeat(64), sourceByteCount: 10 });

    await complete(claimed);

    const job = await jobState(claimed.id);
    assert.equal(job.source_sha256, RENDERED_SHA256);
    assert.equal(Number(job.source_byte_count), RENDERED_BYTE_COUNT);
});

// #1454: the teacher uploads another PDF while a worker renders the first.

// Queuing sets requested_at to now(); the test's job becomes the oldest again
// for the next claim.
async function makeOldest(jobId) {
    await query("UPDATE pdf_render_jobs SET requested_at = '2000-01-01T00:00:00Z' WHERE id = $1;", [jobId]);
}

async function assertQueuedReplacement(jobId) {
    const job = await jobState(jobId);
    assert.equal(job.status, "pending");
    assert.equal(job.attempt_count, 0);
    assert.equal(job.started_at, null);
    assert.equal(job.completed_at, null);
    assert.equal(job.page_count, null);
    assert.equal(job.manifest_path, null);
    assert.equal(job.error_message, null);
    assert.equal(job.source_sha256, REPLACED_SHA256);
    assert.equal(Number(job.source_byte_count), REPLACED_BYTE_COUNT);
    assert.deepEqual(job.metadata, { reason: "case_pdf_uploaded" });
}

test("a PDF queued again during a render is left pending by that render's completion, and the next claim renders it", {
    skip: SKIP_REASON,
}, async () => {
    const claimed = await insertProcessingJob({ sourceSha256: "e".repeat(64), sourceByteCount: 100 });
    await enqueueReplacement(claimed);

    assert.deepEqual((await complete(claimed)).rows, []);
    await assertQueuedReplacement(claimed.id);

    // The next claim renders the new PDF, and its completion completes the job.
    await makeOldest(claimed.id);
    const reclaimed = await claimNext();
    assert.equal(Number(reclaimed.id), Number(claimed.id));
    assert.equal(reclaimed.source_path, `/uploads/cases/${claimed.owner_id}/replacement.pdf`);
    assert.equal(reclaimed.source_sha256, REPLACED_SHA256);
    assert.deepEqual(
        (await complete(reclaimed, getPool(), { sha256: REPLACED_SHA256, byteCount: REPLACED_BYTE_COUNT })).rows,
        [{ status: "completed" }]
    );
    const job = await jobState(claimed.id);
    assert.equal(job.status, "completed");
    assert.equal(job.source_sha256, REPLACED_SHA256);
});

test("a PDF queued again while the completion waits for the row is still left pending", {
    skip: SKIP_REASON,
}, async () => {
    const claimed = await insertProcessingJob();

    // The upload's transaction has queued the new PDF and not committed yet
    // when the worker finishes.
    const upload = await getPool().connect();
    await upload.query("BEGIN");
    await enqueueReplacement(claimed, upload);

    const worker = await getPool().connect();
    const [{ pid }] = (await worker.query("SELECT pg_backend_pid() AS pid;")).rows;
    const completion = complete(claimed, worker).finally(() => worker.release());
    await waitUntilBlockedOnLock(pid);

    await upload.query("COMMIT");
    upload.release();

    assert.deepEqual((await completion).rows, []);
    await assertQueuedReplacement(claimed.id);
    await deleteJob(claimed.id);
});

test("a PDF queued again during a render that fails on its last attempt is left pending with fresh attempts", {
    skip: SKIP_REASON,
}, async () => {
    const claimed = await insertProcessingJob({ attemptCount: 2 });
    assert.equal(claimed.attempt_count, claimed.max_attempts);
    await enqueueReplacement(claimed);

    assert.deepEqual((await fail(claimed)).rows, []);
    await assertQueuedReplacement(claimed.id);
    const [{ due }] = await query("SELECT next_attempt_at <= now() AS due FROM pdf_render_jobs WHERE id = $1;", [claimed.id]);
    assert.equal(due, true);
    await deleteJob(claimed.id);
});

test("a render whose PDF another worker claimed again changes nothing when it ends", {
    skip: SKIP_REASON,
}, async () => {
    const claimed = await insertProcessingJob();
    await enqueueReplacement(claimed);
    await makeOldest(claimed.id);
    const reclaimed = await claimNext();
    assert.equal(Number(reclaimed.id), Number(claimed.id));
    assert.equal(reclaimed.attempt_count, claimed.attempt_count);

    // The first worker's render ends, completed or failed, after the second
    // worker claimed the new PDF.
    assert.deepEqual((await complete(claimed)).rows, []);
    assert.deepEqual((await fail(claimed)).rows, []);
    let job = await jobState(claimed.id);
    assert.equal(job.status, "processing");
    assert.equal(job.metadata[CLAIM_TOKEN_KEY], reclaimed.metadata[CLAIM_TOKEN_KEY]);
    assert.equal(job.page_count, null);

    assert.deepEqual(
        (await complete(reclaimed, getPool(), { sha256: REPLACED_SHA256, byteCount: REPLACED_BYTE_COUNT })).rows,
        [{ status: "completed" }]
    );
    job = await jobState(claimed.id);
    assert.equal(job.status, "completed");
    assert.equal(job.source_sha256, REPLACED_SHA256);
});
