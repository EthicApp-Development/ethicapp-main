// Integration tests for takeout requests (V52, #1299), against a real
// PostgreSQL database with migrations V1-V52 applied and a temporary uploads
// root: one request in progress per teacher, also under concurrent requests;
// a new request replacing the ready package; the lease of a claim; the
// processor building a package and failing one; the retention rules; and the
// rows deleted with their account.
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

import { createTakeoutPackageBuilder } from "../takeout-package-builder.js";
import { createTakeoutProcessor } from "../takeout-processor.js";
import { TakeoutRequestsStore } from "../takeout-requests.store.js";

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
const BASE_URL = "https://ethicapp.example.org";

// The processor with the package assembly (#1302) on this database.
function packageProcessor(store, root) {
    return createTakeoutProcessor({
        store,
        uploadsRoot:  root,
        logger:       silentLogger,
        buildPackage: createTakeoutPackageBuilder({ dbQuery, uploadsPath: root, logger: silentLogger }),
    });
}

async function insertTeacher() {
    const rows = await dbQuery(
        `INSERT INTO users (name, mail, role)
         VALUES ('IT teacher', $1, 'P')
         RETURNING id`,
        [`it-1299-${randomUUID()}@example.com`]
    );
    return rows[0].id;
}

async function requestsOf(userId) {
    return dbQuery(
        `SELECT id, status, file_path, size_bytes, error_code, attempts,
                expires_at - ready_at = interval '7 days' AS kept_seven_days
         FROM takeout_requests
         WHERE user_id = $1
         ORDER BY requested_at`,
        [userId]
    );
}

function makeRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-it-takeouts-"));
}

// The processor limited to one teacher, so concurrent suites never interfere.
async function processFor(processor, userId) {
    return processor.processDue({ userId });
}

test("a teacher has one request in progress, also when asking concurrently", { skip: SKIP_REASON }, async () => {
    const store = new TakeoutRequestsStore({ dbQuery });
    const teacher = await insertTeacher();

    const results = await Promise.all(Array.from({ length: 6 }, () => store.createOrGetInProgress(teacher)));

    assert.equal(new Set(results.map(result => result.request.id)).size, 1);
    assert.equal(results.filter(result => result.created).length, 1);
    assert.equal((await requestsOf(teacher)).length, 1);

    const again = await store.createOrGetInProgress(teacher);
    assert.equal(again.created, false);
    assert.equal(again.request.id, results[0].request.id);
});

test("the partial unique index refuses a second request in progress", { skip: SKIP_REASON }, async () => {
    const teacher = await insertTeacher();
    await dbQuery("INSERT INTO takeout_requests (user_id) VALUES ($1)", [teacher]);

    await assert.rejects(
        dbQuery("INSERT INTO takeout_requests (user_id, status) VALUES ($1, 'processing')", [teacher]),
        error => error.code === "23505" && error.constraint === "takeout_requests_one_in_progress"
    );
    await dbQuery("INSERT INTO takeout_requests (user_id, status, error_code) VALUES ($1, 'failed', 'X')", [teacher]);
});

test("the checks refuse a ready request without its package and a foreign path", { skip: SKIP_REASON }, async () => {
    const teacher = await insertTeacher();

    await assert.rejects(
        dbQuery("INSERT INTO takeout_requests (user_id, status) VALUES ($1, 'ready')", [teacher]),
        error => error.constraint === "takeout_requests_ready_check"
    );
    await assert.rejects(
        dbQuery("INSERT INTO takeout_requests (user_id, file_path) VALUES ($1, 'cases/1/case.pdf')", [teacher]),
        error => error.constraint === "takeout_requests_file_path_check"
    );
    await assert.rejects(
        dbQuery("INSERT INTO takeout_requests (user_id, status) VALUES ($1, 'failed')", [teacher]),
        error => error.constraint === "takeout_requests_failed_check"
    );
    await assert.rejects(
        dbQuery("INSERT INTO takeout_requests (user_id, status) VALUES ($1, 'done')", [teacher]),
        error => error.constraint === "takeout_requests_status_check"
    );
});

test("the processor builds a package, and a new request replaces it", { skip: SKIP_REASON }, async () => {
    const root = makeRoot();
    try {
        const store = new TakeoutRequestsStore({ dbQuery });
        const processor = packageProcessor(store, root);
        const teacher = await insertTeacher();
        const first = (await store.createOrGetInProgress(teacher, { sourceBaseUrl: BASE_URL })).request;

        assert.deepEqual(await processFor(processor, teacher), { done: 1, retrying: 0, failed: 0 });

        const [ready] = await requestsOf(teacher);
        assert.equal(ready.status, "ready");
        assert.equal(ready.file_path, `takeouts/${teacher}/${first.id}.zip`);
        assert.equal(Number(ready.size_bytes), fs.statSync(path.join(root, ready.file_path)).size);
        assert.equal(ready.kept_seven_days, true);
        assert.equal(fs.existsSync(path.join(root, ready.file_path)), true);

        const latest = await store.findLatestForUser(teacher);
        assert.equal(latest.id, first.id);
        assert.equal(latest.status, "ready");

        const second = (await store.createOrGetInProgress(teacher, { sourceBaseUrl: BASE_URL })).request;
        assert.equal((await requestsOf(teacher))[0].status, "expired");

        await processFor(processor, teacher);

        const [expired, replacement] = await requestsOf(teacher);
        assert.equal(expired.file_path, null);
        assert.equal(fs.existsSync(path.join(root, `takeouts/${teacher}/${first.id}.zip`)), false);
        assert.equal(replacement.id, second.id);
        assert.equal(replacement.status, "ready");
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("a failed build records its code, and the teacher may ask again", { skip: SKIP_REASON }, async () => {
    const root = makeRoot();
    try {
        const store = new TakeoutRequestsStore({ dbQuery });
        const processor = createTakeoutProcessor({
            store,
            uploadsRoot:  root,
            logger:       silentLogger,
            buildPackage: async () => {
                throw Object.assign(new Error("not yet"), { code: "PACKAGE_BUILDER_UNAVAILABLE" });
            },
        });
        const teacher = await insertTeacher();
        await store.createOrGetInProgress(teacher);

        assert.deepEqual(await processFor(processor, teacher), { done: 0, retrying: 0, failed: 1 });

        const [failed] = await requestsOf(teacher);
        assert.equal(failed.status, "failed");
        assert.equal(failed.error_code, "PACKAGE_BUILDER_UNAVAILABLE");
        assert.equal(failed.attempts, 1);
        assert.equal((await store.createOrGetInProgress(teacher)).created, true);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("a claim's lease keeps others away until it ends", { skip: SKIP_REASON }, async () => {
    const store = new TakeoutRequestsStore({ dbQuery });
    const teacher = await insertTeacher();
    const { request } = await store.createOrGetInProgress(teacher);

    const claimed = await store.claimDue({ limit: 1, leaseMs: 60_000, userId: teacher });
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0].status, "processing");
    assert.equal((await store.claimDue({ limit: 1, leaseMs: 60_000, userId: teacher })).length, 0);

    // The process that claimed it died; its lease ends.
    await dbQuery(
        "UPDATE takeout_requests SET next_attempt_at = now() - interval '1 second' WHERE id = $1",
        [request.id]
    );
    const reclaimed = await store.claimDue({ limit: 1, leaseMs: 60_000, userId: teacher });
    assert.equal(reclaimed.length, 1);
    assert.equal(reclaimed[0].id, request.id);
});

test("ready packages past their period expire and lose their file", { skip: SKIP_REASON }, async () => {
    const root = makeRoot();
    try {
        const store = new TakeoutRequestsStore({ dbQuery });
        const processor = packageProcessor(store, root);
        const teacher = await insertTeacher();
        const { request } = await store.createOrGetInProgress(teacher, { sourceBaseUrl: BASE_URL });
        await processFor(processor, teacher);
        const filePath = path.join(root, `takeouts/${teacher}/${request.id}.zip`);
        assert.equal(fs.existsSync(filePath), true);

        await dbQuery(
            `UPDATE takeout_requests
             SET ready_at = now() - interval '8 days', expires_at = now() - interval '1 day'
             WHERE id = $1`,
            [request.id]
        );
        await processFor(processor, teacher);

        const [expired] = await requestsOf(teacher);
        assert.equal(expired.status, "expired");
        assert.equal(expired.file_path, null);
        assert.equal(fs.existsSync(filePath), false);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test("deleting an account deletes its requests", { skip: SKIP_REASON }, async () => {
    const store = new TakeoutRequestsStore({ dbQuery });
    const teacher = await insertTeacher();
    await store.createOrGetInProgress(teacher);

    await dbQuery("DELETE FROM users WHERE id = $1", [teacher]);

    assert.equal((await requestsOf(teacher)).length, 0);
});
