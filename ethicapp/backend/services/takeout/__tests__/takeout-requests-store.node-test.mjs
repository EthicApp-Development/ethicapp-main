// The SQL of TakeoutRequestsStore (#1299) and of the leased queue it shares
// with the erasure and upload deletion stores, with a recording dbQuery in
// place of PostgreSQL. The integration test runs the same statements against
// a real database.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    CREATE_OR_GET_IN_PROGRESS_SQL,
    LATEST_FOR_USER_SQL,
    TakeoutRequestsStore,
} from "../takeout-requests.store.js";
import { PACKAGE_RETENTION_MS } from "../takeout-retention.js";
import { UserErasureRequestsStore } from "../../user-erasure/user-erasure-requests.store.js";
import { LeasedRequestStore } from "../../leased-queue/leased-request-store.js";

const REQUEST_ID = "3f2b8f8e-4b1a-4c55-9f8e-0d5c3a1b2c3d";

function row(fields = {}) {
    return {
        id:              REQUEST_ID,
        user_id:         5,
        status:          "requested",
        attempts:        0,
        next_attempt_at: new Date(),
        last_attempt_at: null,
        file_path:       null,
        size_bytes:      null,
        error_code:      null,
        requested_at:    new Date(),
        ready_at:        null,
        expires_at:      null,
        downloaded_at:   null,
        ...fields,
    };
}

function recordingDb(answers = []) {
    const calls = [];
    const dbQuery = async (sql, params) => {
        calls.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
        return answers.length > 0 ? answers.shift() : [];
    };
    return { calls, dbQuery };
}

describe("takeout requests store (#1299)", () => {
    it("records a request for the given user only", async () => {
        const { calls, dbQuery } = recordingDb([[{ ...row(), created: true }]]);
        const store = new TakeoutRequestsStore({ dbQuery });

        const { request, created } = await store.createOrGetInProgress(5);

        assert.equal(created, true);
        assert.equal(request.id, REQUEST_ID);
        assert.equal(request.userId, 5);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].sql, CREATE_OR_GET_IN_PROGRESS_SQL.replace(/\s+/g, " ").trim());
        assert.deepEqual(calls[0].params, [5, null]);
        assert.match(calls[0].sql, /ON CONFLICT DO NOTHING/);
        assert.match(calls[0].sql, /SET status = 'expired' WHERE user_id = \$1 AND status = 'ready'/);
    });

    it("records the origin the teacher used with a new request", async () => {
        const { calls, dbQuery } = recordingDb([[{
            ...row({ source_base_url: "https://ethicapp.example.org" }),
            created: true,
        }]]);
        const store = new TakeoutRequestsStore({ dbQuery });

        const { request } = await store.createOrGetInProgress(5, {
            sourceBaseUrl: "https://ethicapp.example.org",
        });

        assert.deepEqual(calls[0].params, [5, "https://ethicapp.example.org"]);
        assert.match(calls[0].sql, /INSERT INTO takeout_requests \(user_id, source_base_url\) SELECT \$1, \$2::text/);
        assert.equal(request.sourceBaseUrl, "https://ethicapp.example.org");
    });

    it("finds a downloadable package and records its download by user and id together", async () => {
        const ready = row({
            status:     "ready",
            file_path:  `takeouts/5/${REQUEST_ID}.zip`,
            size_bytes: "120",
            ready_at:   new Date(),
            expires_at: new Date(Date.now() + 1000),
        });
        const { calls, dbQuery } = recordingDb([[ready], [{ id: REQUEST_ID }], [], []]);
        const store = new TakeoutRequestsStore({ dbQuery });

        assert.equal((await store.findDownloadable(5, REQUEST_ID)).filePath, `takeouts/5/${REQUEST_ID}.zip`);
        assert.equal(await store.recordDownload(5, REQUEST_ID), true);
        assert.equal(await store.findDownloadable(6, REQUEST_ID), null);
        assert.equal(await store.recordDownload(6, REQUEST_ID), false);

        for (const call of calls) {
            assert.match(call.sql, /WHERE id = \$2 AND user_id = \$1 AND status = 'ready' AND expires_at > now\(\)/);
        }
        assert.deepEqual(calls.map(call => call.params), [
            [5, REQUEST_ID], [5, REQUEST_ID], [6, REQUEST_ID], [6, REQUEST_ID],
        ]);
        assert.match(calls[1].sql, /^UPDATE takeout_requests SET downloaded_at = now\(\)/);
    });

    it("reads again when a concurrent request won the insert", async () => {
        const { calls, dbQuery } = recordingDb([[], [{ ...row({ status: "processing" }), created: false }]]);
        const store = new TakeoutRequestsStore({ dbQuery });

        const { request, created } = await store.createOrGetInProgress(5);

        assert.equal(created, false);
        assert.equal(request.status, "processing");
        assert.equal(calls.length, 2);
    });

    it("gives up after a few empty answers", async () => {
        const { dbQuery } = recordingDb();
        const store = new TakeoutRequestsStore({ dbQuery });

        await assert.rejects(store.createOrGetInProgress(5));
    });

    it("reads the latest request of the given user only", async () => {
        const { calls, dbQuery } = recordingDb([[row({ status: "ready", size_bytes: "22" })]]);
        const store = new TakeoutRequestsStore({ dbQuery });

        const request = await store.findLatestForUser(5);

        assert.equal(request.sizeBytes, 22);
        assert.deepEqual(calls[0].params, [5]);
        assert.equal(calls[0].sql, LATEST_FOR_USER_SQL.replace(/\s+/g, " ").trim());
        assert.match(calls[0].sql, /WHERE user_id = \$1 ORDER BY requested_at DESC, id DESC LIMIT 1/);
        assert.equal(await new TakeoutRequestsStore({ dbQuery: recordingDb().dbQuery }).findLatestForUser(5), null);
    });

    it("claims requested requests and expired leases, moving them to processing", async () => {
        const { calls, dbQuery } = recordingDb([[row({ status: "processing" })]]);
        const store = new TakeoutRequestsStore({ dbQuery });

        const claimed = await store.claimDue({ limit: 1, leaseMs: 1000, userId: null });

        assert.equal(claimed[0].status, "processing");
        assert.match(calls[0].sql, /SET status = 'processing', next_attempt_at = now\(\)/);
        assert.match(calls[0].sql, /WHERE status IN \('requested', 'processing'\) AND next_attempt_at <= now\(\)/);
        assert.match(calls[0].sql, /FOR UPDATE SKIP LOCKED/);
        assert.deepEqual(calls[0].params, [1, 1000, null]);
    });

    it("records a ready package with its retention, and a failure with its code", async () => {
        const { calls, dbQuery } = recordingDb([[{ id: REQUEST_ID }], []]);
        const store = new TakeoutRequestsStore({ dbQuery });

        assert.equal(await store.markDone(REQUEST_ID, { filePath: "takeouts/5/x.zip", sizeBytes: 22 }), true);
        assert.equal(await store.markDone(REQUEST_ID, { filePath: "takeouts/5/x.zip", sizeBytes: 22 }), false);
        await store.markFailed(REQUEST_ID, "PACKAGE_BUILD_FAILED");
        await store.markRetry(REQUEST_ID, "FS_EBUSY", 60_000);

        assert.match(calls[0].sql, /SET status = 'ready'/);
        assert.match(calls[0].sql, /AND status IN \('requested', 'processing'\)/);
        assert.deepEqual(calls[0].params, [REQUEST_ID, "takeouts/5/x.zip", 22, PACKAGE_RETENTION_MS]);
        assert.match(calls[2].sql, /SET status = 'failed', attempts = attempts \+ 1, error_code = \$2/);
        assert.match(calls[2].sql, /AND status IN \('requested', 'processing'\)/);
        assert.match(calls[3].sql, /SET status = 'requested', attempts = attempts \+ 1, error_code = \$2/);
        await assert.rejects(store.markCompleted(REQUEST_ID, "skipped"));
    });

    it("expires due packages and clears the path of a deleted file", async () => {
        const { calls, dbQuery } = recordingDb([[{ id: REQUEST_ID }]]);
        const store = new TakeoutRequestsStore({ dbQuery });

        assert.equal(await store.expireDuePackages(), 1);
        await store.listExpiredWithFile({ limit: 20 });
        await store.clearFilePath(REQUEST_ID);

        assert.match(calls[0].sql, /SET status = 'expired' WHERE status = 'ready' AND expires_at <= now\(\)/);
        assert.match(calls[1].sql, /WHERE status = 'expired' AND file_path IS NOT NULL/);
        assert.deepEqual(calls[2].params, [REQUEST_ID]);
    });
});

describe("leased request store defaults", () => {
    it("keeps the pending, done and failed lifecycle of the existing tables", async () => {
        const { calls, dbQuery } = recordingDb();
        const store = new UserErasureRequestsStore({ dbQuery });

        await store.claimDue({ limit: 10, leaseMs: 1000 });
        await store.markDone(1);
        await store.markRetry(1, "SERVICE_UNAVAILABLE", 60_000);
        await store.markFailed(1, "SERVICE_REJECTED");
        await store.resetForRetry(5);

        assert.match(calls[0].sql, /SET status = 'pending', next_attempt_at/);
        assert.match(calls[0].sql, /WHERE status = 'pending' AND next_attempt_at <= now\(\)/);
        assert.match(calls[1].sql, /last_error = \$3, completed_at = now\(\) WHERE id = \$1 AND status = 'pending'/);
        assert.match(calls[2].sql, /SET status = 'pending', attempts = attempts \+ 1, last_error = \$2/);
        assert.match(calls[3].sql, /SET status = 'failed', attempts = attempts \+ 1, last_error = \$2/);
        assert.match(calls[4].sql, /SET status = 'pending', attempts = 0/);
    });

    it("refuses statuses and columns that are not plain identifiers", () => {
        const base = { table: "t", columns: ["id"], toRequest: value => value };
        assert.throws(() => new LeasedRequestStore({ ...base, statuses: { pending: "x'; DROP" } }), TypeError);
        assert.throws(() => new LeasedRequestStore({ ...base, errorColumn: "a b" }), TypeError);
    });
});
