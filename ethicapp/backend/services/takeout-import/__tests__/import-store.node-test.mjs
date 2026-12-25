// TakeoutImportsStore (#1461) with a fake query function: the statements'
// parameters, the rows they map, and the checks on reported progress. The
// SQL runs against PostgreSQL in takeout-imports.integration-test.mjs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    CREATE_UPLOADED_SQL,
    IN_PROGRESS_FOR_USER_SQL,
    LATEST_FOR_USER_SQL,
    normalizeProgress,
    RECORD_PROGRESS_SQL,
    TAKEOUT_IMPORT_STAGES,
    TakeoutImportsStore,
} from "../import-store.js";
import { IMPORT_RECORD_RETENTION_MS } from "../import-retention.js";

const IMPORT_ID = "0b5a1c9e-1111-4a2b-8c3d-000000000001";

function row(fields = {}) {
    return {
        id:               IMPORT_ID,
        user_id:          "5",
        status:           "uploaded",
        attempts:         "0",
        next_attempt_at:  new Date("2026-12-25T12:00:00Z"),
        last_attempt_at:  null,
        file_path:        `takeout-imports/5/${IMPORT_ID}.zip`,
        size_bytes:       "1024",
        stage:            null,
        processed_items:  0,
        total_items:      null,
        error_code:       null,
        error_entry_path: null,
        summary:          null,
        uploaded_at:      new Date("2026-12-25T12:00:00Z"),
        finished_at:      null,
        ...fields,
    };
}

function fakeStore(answers = []) {
    const calls = [];
    const store = new TakeoutImportsStore({
        dbQuery: async (sql, params) => {
            calls.push({ sql, params });
            return answers.length > 0 ? answers.shift() : [];
        },
    });
    return { store, calls };
}

describe("TakeoutImportsStore (#1461)", () => {
    it("records an upload and maps the row", async () => {
        const { store, calls } = fakeStore([[{ ...row(), created: true }]]);

        const result = await store.createUploaded({
            id: IMPORT_ID, userId: 5, filePath: `takeout-imports/5/${IMPORT_ID}.zip`, sizeBytes: 1024,
        });

        assert.equal(calls[0].sql, CREATE_UPLOADED_SQL);
        assert.deepEqual(calls[0].params, [IMPORT_ID, 5, `takeout-imports/5/${IMPORT_ID}.zip`, 1024]);
        assert.equal(result.created, true);
        assert.deepEqual(result.import, {
            id:             IMPORT_ID,
            userId:         5,
            status:         "uploaded",
            attempts:       0,
            nextAttemptAt:  new Date("2026-12-25T12:00:00Z"),
            lastAttemptAt:  null,
            filePath:       `takeout-imports/5/${IMPORT_ID}.zip`,
            sizeBytes:      1024,
            stage:          null,
            processedItems: 0,
            totalItems:     null,
            errorCode:      null,
            errorEntryPath: null,
            summary:        null,
            uploadedAt:     new Date("2026-12-25T12:00:00Z"),
            finishedAt:     null,
        });
    });

    it("returns the import in progress instead of recording another, and reads again after a lost race", async () => {
        const inProgress = { ...row({ status: "processing" }), created: false };
        const { store, calls } = fakeStore([[], [inProgress]]);

        const result = await store.createUploaded({ id: IMPORT_ID, userId: 5, filePath: "x", sizeBytes: 1 });

        assert.equal(calls.length, 2);
        assert.equal(result.created, false);
        assert.equal(result.import.status, "processing");
    });

    it("gives up after three empty answers", async () => {
        const { store, calls } = fakeStore([[], [], []]);

        await assert.rejects(store.createUploaded({ id: IMPORT_ID, userId: 5, filePath: "x", sizeBytes: 1 }));
        assert.equal(calls.length, 3);
    });

    it("refuses a second import in progress in the statement itself", () => {
        assert.match(CREATE_UPLOADED_SQL, /WHERE NOT EXISTS \(SELECT 1 FROM in_progress\)\s+ON CONFLICT DO NOTHING/);
        assert.match(CREATE_UPLOADED_SQL, /status IN \('uploaded', 'processing'\)/);
    });

    it("reads a user's latest import and the one in progress, scoped to the user", async () => {
        const { store, calls } = fakeStore([[row({ size_bytes: null })], []]);

        const latest = await store.findLatestForUser(5);
        const inProgress = await store.findInProgressForUser(5);

        assert.equal(calls[0].sql, LATEST_FOR_USER_SQL);
        assert.equal(calls[1].sql, IN_PROGRESS_FOR_USER_SQL);
        assert.deepEqual(calls.map(call => call.params), [[5], [5]]);
        assert.equal(latest.sizeBytes, null);
        assert.equal(inProgress, null);
    });

    it("records progress with its lease, and tells whether the import is still processing", async () => {
        const { store, calls } = fakeStore([[{ id: IMPORT_ID }], []]);

        assert.equal(await store.recordProgress(IMPORT_ID, { stage: "cases", processedItems: 1, totalItems: 3 }, 600000), true);
        assert.equal(await store.recordProgress(IMPORT_ID, { processedItems: 2 }, 600000), false);

        assert.equal(calls[0].sql, RECORD_PROGRESS_SQL);
        assert.deepEqual(calls[0].params, [IMPORT_ID, "cases", 1, 3, 600000]);
        assert.deepEqual(calls[1].params, [IMPORT_ID, null, 2, null, 600000]);
        assert.match(RECORD_PROGRESS_SQL, /AND status = 'processing'/);
        assert.match(RECORD_PROGRESS_SQL, /GREATEST\(processed_items, COALESCE\(\$3::integer, 0\)\)/);
        assert.match(RECORD_PROGRESS_SQL, /ARRAY\['validating', 'cases', 'designs', 'finishing'\]/);
    });

    it("checks reported progress before writing it", async () => {
        const { store, calls } = fakeStore();

        await assert.rejects(store.recordProgress(IMPORT_ID, { stage: "activities" }, 1), /Unknown takeout import stage/);
        await assert.rejects(store.recordProgress(IMPORT_ID, { processedItems: 1.5 }, 1), /non-negative integer/);
        await assert.rejects(store.recordProgress(IMPORT_ID, { processedItems: 4, totalItems: 3 }, 1), /cannot exceed/);
        assert.equal(calls.length, 0);
        assert.deepEqual(normalizeProgress({}), { stage: null, processedItems: null, totalItems: null });
        assert.deepEqual(TAKEOUT_IMPORT_STAGES, ["validating", "cases", "designs", "finishing"]);
    });

    it("completes an import with its summary, and fails one with its code and entry path", async () => {
        const { store, calls } = fakeStore([[{ id: IMPORT_ID }], [], [{ id: IMPORT_ID }]]);

        assert.equal(await store.markDone(IMPORT_ID, { summary: { cases: [] } }), true);
        assert.equal(await store.markDone(IMPORT_ID), false);
        assert.equal(await store.markFailed(IMPORT_ID, "INVALID_ENTRY", { entryPath: "manifest.json" }), true);

        assert.deepEqual(calls[0].params, [IMPORT_ID, "{\"cases\":[]}"]);
        assert.deepEqual(calls[1].params, [IMPORT_ID, null]);
        assert.deepEqual(calls[2].params, [IMPORT_ID, "INVALID_ENTRY", "manifest.json", null]);
        for (const call of calls) {
            assert.match(call.sql, /AND status IN \('uploaded', 'processing'\)/);
            assert.match(call.sql, /finished_at = now\(\)/);
        }
        await assert.rejects(store.markCompleted(IMPORT_ID), /markDone or markFailed/);
    });

    it("lists finished imports with a file, clears it, and deletes rows past the retention", async () => {
        const { store, calls } = fakeStore([
            [row({ status: "failed", error_code: "IMPORT_FAILED" })],
            [],
            [{ id: "a" }, { id: "b" }],
        ]);

        const finished = await store.listFinishedWithFile({ limit: 20 });
        await store.clearFilePath(IMPORT_ID);
        const deleted = await store.deleteExpiredRecords();

        assert.equal(finished[0].errorCode, "IMPORT_FAILED");
        assert.deepEqual(calls[0].params, [20]);
        assert.match(calls[1].sql, /AND status IN \('completed', 'failed'\)/);
        assert.deepEqual(calls[2].params, [IMPORT_RECORD_RETENTION_MS]);
        assert.match(calls[2].sql, /AND file_path IS NULL/);
        assert.equal(deleted, 2);
    });

    it("claims due imports, moving them from uploaded to processing", async () => {
        const { store, calls } = fakeStore([[row({ status: "processing" })]]);

        const claimed = await store.claimDue({ limit: 1, leaseMs: 600000, userId: null });

        assert.equal(claimed[0].status, "processing");
        assert.match(calls[0].sql, /SET status = 'processing'/);
        assert.match(calls[0].sql, /status IN \('uploaded', 'processing'\)/);
    });

    it("reads the owners of files for the orphan sweep, and nothing when there is nothing to ask", async () => {
        const { store, calls } = fakeStore([[{ ...row(), lease_live: true }]]);

        assert.deepEqual(await store.findFileOwners([], []), []);
        const owners = await store.findFileOwners([IMPORT_ID], [5]);

        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0].params, [[IMPORT_ID], [5]]);
        assert.deepEqual(owners, [{
            id: IMPORT_ID, userId: 5, status: "uploaded", filePath: `takeout-imports/5/${IMPORT_ID}.zip`, leaseLive: true,
        }]);
    });
});
