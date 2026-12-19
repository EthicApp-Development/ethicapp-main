// The takeout request and status API (#1299): POST /takeout and GET /takeout
// act on the session's own account only, return the request in progress
// instead of a second one, and refuse every role but a teacher. The store is
// the in-memory stand-in of the takeout service tests.
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { createTakeoutRouter, takeoutRequestView } from "../takeout.js";
import { requestRouter } from "./fake-pg-pool.mjs";
import {
    createClock,
    createInMemoryTakeoutStore,
} from "../../services/takeout/__tests__/in-memory-takeout-store.mjs";
import { PACKAGE_RETENTION_MS } from "../../services/takeout/takeout-retention.js";

const TEACHER = Object.freeze({ uid: 5, role: "P" });
const OTHER_TEACHER = Object.freeze({ uid: 6, role: "P" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });
const ADMIN = Object.freeze({ uid: 1, role: "S" });
const IMPERSONATING_ADMIN = Object.freeze({
    uid:           TEACHER.uid,
    role:          "P",
    impersonating: true,
    authUid:       1,
    authRole:      "S",
});

const silentLogger = { error() {} };

describe("takeout API (#1299)", () => {
    let clock;
    let store;
    let router;

    function send(session, method) {
        return requestRouter(router, { method, path: "/takeout", session });
    }

    beforeEach(() => {
        clock = createClock();
        store = createInMemoryTakeoutStore({ clock });
        router = createTakeoutRouter({ store, now: clock.now, logger: silentLogger });
    });

    it("records a request, and returns the same one while it is in progress", async () => {
        const first = await send(TEACHER, "POST");
        const second = await send(TEACHER, "POST");

        assert.equal(first.status, 202);
        assert.equal(first.body.created, true);
        assert.equal(first.body.request.status, "requested");
        assert.equal(second.status, 200);
        assert.equal(second.body.created, false);
        assert.equal(second.body.request.id, first.body.request.id);
        assert.equal(store.rows.length, 1);
        assert.equal(store.rows[0].userId, TEACHER.uid);
    });

    it("returns the status of the teacher's latest request", async () => {
        const empty = await send(TEACHER, "GET");
        assert.deepEqual(empty, { status: 200, body: { request: null } });

        const created = await send(TEACHER, "POST");
        const read = await send(TEACHER, "GET");

        assert.equal(read.status, 200);
        assert.deepEqual(read.body.request, created.body.request);
        assert.deepEqual(Object.keys(read.body.request).sort(), [
            "downloadedAt", "errorCode", "expiresAt", "id", "readyAt", "requestedAt", "sizeBytes", "status",
        ]);
        assert.equal(read.body.request.requestedAt, new Date(clock.now()).toISOString());
    });

    it("never returns or reuses another teacher's request", async () => {
        const others = await send(OTHER_TEACHER, "POST");

        assert.deepEqual(await send(TEACHER, "GET"), { status: 200, body: { request: null } });

        const own = await send(TEACHER, "POST");
        assert.equal(own.status, 202);
        assert.notEqual(own.body.request.id, others.body.request.id);
        assert.equal((await send(OTHER_TEACHER, "GET")).body.request.id, others.body.request.id);
        assert.equal((await send(TEACHER, "GET")).body.request.id, own.body.request.id);
    });

    it("ignores any id or user the client sends", async () => {
        const others = await send(OTHER_TEACHER, "POST");

        const response = await requestRouter(router, {
            method:  "POST",
            path:    "/takeout",
            session: TEACHER,
            body:    { id: others.body.request.id, userId: OTHER_TEACHER.uid },
        });

        assert.equal(response.status, 202);
        assert.notEqual(response.body.request.id, others.body.request.id);
        assert.equal(store.rows.filter(row => row.userId === TEACHER.uid).length, 1);
    });

    it("shows a ready package with its size and expiry, and as expired past it", async () => {
        await send(TEACHER, "POST");
        const [row] = await store.claimDue({ limit: 1, leaseMs: 1000 });
        await store.markDone(row.id, { filePath: `takeouts/5/${row.id}.zip`, sizeBytes: 22 });

        const ready = (await send(TEACHER, "GET")).body.request;
        assert.equal(ready.status, "ready");
        assert.equal(ready.sizeBytes, 22);
        assert.equal(ready.expiresAt, new Date(clock.now() + PACKAGE_RETENTION_MS).toISOString());
        assert.equal(ready.errorCode, null);

        clock.advance(PACKAGE_RETENTION_MS);
        assert.equal((await send(TEACHER, "GET")).body.request.status, "expired");
    });

    it("replaces a ready package with a new request", async () => {
        await send(TEACHER, "POST");
        const [row] = await store.claimDue({ limit: 1, leaseMs: 1000 });
        await store.markDone(row.id, { filePath: `takeouts/5/${row.id}.zip`, sizeBytes: 22 });

        const replacement = await send(TEACHER, "POST");

        assert.equal(replacement.status, 202);
        assert.notEqual(replacement.body.request.id, row.id);
        assert.equal(store.rows.find(candidate => candidate.id === row.id).status, "expired");
    });

    it("shows a failure's code", async () => {
        await send(TEACHER, "POST");
        const [row] = await store.claimDue({ limit: 1, leaseMs: 1000 });
        await store.markFailed(row.id, "PACKAGE_BUILD_FAILED");

        const failed = (await send(TEACHER, "GET")).body.request;
        assert.equal(failed.status, "failed");
        assert.equal(failed.errorCode, "PACKAGE_BUILD_FAILED");
    });

    for (const [name, session, status] of [
        ["a student", STUDENT, 403],
        ["an administrator", ADMIN, 403],
        ["a request without a session", {}, 401],
    ]) {
        it(`refuses ${name}`, async () => {
            for (const method of ["GET", "POST"]) {
                const response = await send(session, method);
                assert.equal(response.status, status, method);
            }
            assert.equal(store.rows.length, 0);
        });
    }

    it("refuses a request from an administrator impersonating a teacher, who may read the status", async () => {
        const refused = await send(IMPERSONATING_ADMIN, "POST");
        assert.equal(refused.status, 403);
        assert.equal(refused.body.code, "IMPERSONATION_NOT_ALLOWED");
        assert.equal(store.rows.length, 0);

        await send(TEACHER, "POST");
        const read = await send(IMPERSONATING_ADMIN, "GET");
        assert.equal(read.status, 200);
        assert.equal(read.body.request.status, "requested");
    });

    it("answers 500 with a code when the store fails", async () => {
        const failing = {
            async findLatestForUser() {
                throw new Error("database down");
            },
            async createOrGetInProgress() {
                throw new Error("database down");
            },
        };
        router = createTakeoutRouter({ store: failing, logger: silentLogger });

        for (const method of ["GET", "POST"]) {
            const response = await send(TEACHER, method);
            assert.equal(response.status, 500);
            assert.equal(response.body.code, "INTERNAL_ERROR");
        }
    });
});

describe("takeout request view", () => {
    it("is null without a request, and hides the error code unless failed", () => {
        assert.equal(takeoutRequestView(null), null);
        const view = takeoutRequestView({
            id:          "x",
            status:      "requested",
            errorCode:   "FS_EBUSY",
            requestedAt: "2026-12-19T12:00:00.000Z",
        });
        assert.equal(view.errorCode, null);
        assert.equal(view.requestedAt, "2026-12-19T12:00:00.000Z");
    });
});
