// The takeout request and status API (#1299): POST /takeout and GET /takeout
// act on the session's own account only, return the request in progress
// instead of a second one, and refuse every role but a teacher. The download
// (#1302) serves a ready package to its owner only, 404 to everyone else. The
// store is the in-memory stand-in of the takeout service tests.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import express from "express";

import {
    createTakeoutRouter,
    takeoutDownloadFileName,
    takeoutRequestView,
} from "../takeout.js";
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

const silentLogger = { error() {}, warn() {} };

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

// Serves the router on a real port and returns the response with its headers
// and raw body.
async function requestWithHeaders(router, { path: requestPath, session, headers = {}, method = "GET" }) {
    const app = express();
    app.use((req, res, next) => {
        req.session = session;
        next();
    });
    app.use(router);
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    try {
        const response = await fetch(`http://127.0.0.1:${server.address().port}${requestPath}`, { method, headers });
        const body = Buffer.from(await response.arrayBuffer());
        return { status: response.status, headers: response.headers, body };
    } finally {
        // The client keeps its connection alive after a streamed body.
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    }
}

describe("takeout POST records the origin the teacher used (#1302)", () => {
    it("records the Origin with its port when its host is the request's host", async () => {
        const store = createInMemoryTakeoutStore();
        const router = createTakeoutRouter({ store, logger: silentLogger });

        const response = await requestWithHeaders(router, {
            path:    "/takeout",
            method:  "POST",
            session: TEACHER,
            headers: { Origin: "http://127.0.0.1:8080" },
        });

        assert.equal(response.status, 202);
        assert.equal(store.rows[0].sourceBaseUrl, "http://127.0.0.1:8080");
    });
});

describe("takeout download (#1302)", () => {
    const PACKAGE = Buffer.from("PK fake package bytes");
    let root;
    let clock;
    let store;
    let router;
    let ready;

    function download(session, id = ready.id) {
        return requestWithHeaders(router, { path: `/takeout/${id}/download`, session });
    }

    function writePackage(request) {
        const filePath = path.join(root, request.filePath);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, PACKAGE);
    }

    function readyPackage(userId, fields = {}) {
        const id = crypto.randomUUID();
        const request = store.insert({
            id,
            userId,
            status:    "ready",
            filePath:  `takeouts/${userId}/${id}.zip`,
            sizeBytes: PACKAGE.length,
            readyAt:   new Date(clock.now()),
            expiresAt: new Date(clock.now() + PACKAGE_RETENTION_MS),
            ...fields,
        });
        writePackage(request);
        return request;
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-takeout-download-"));
        clock = createClock();
        store = createInMemoryTakeoutStore({ clock });
        router = createTakeoutRouter({ store, now: clock.now, logger: silentLogger, uploadsRoot: root });
        ready = readyPackage(TEACHER.uid);
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("streams the owner's ready package as an attachment that is never cached, and records the download", async () => {
        clock.advance(60_000);
        const response = await download(TEACHER);

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, PACKAGE);
        assert.equal(response.headers.get("content-type"), "application/zip");
        assert.equal(response.headers.get("content-length"), String(PACKAGE.length));
        assert.equal(response.headers.get("content-disposition"),
            "attachment; filename=\"ethicapp-takeout-2026-12-19.zip\"");
        assert.equal(response.headers.get("cache-control"), "private, no-store");
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert.equal(store.rows[0].downloadedAt.getTime(), clock.now());
    });

    it("can be downloaded any number of times until it expires, then 404", async () => {
        assert.equal((await download(TEACHER)).status, 200);
        clock.advance(PACKAGE_RETENTION_MS - 1);
        assert.equal((await download(TEACHER)).status, 200);
        assert.equal(store.rows[0].downloadedAt.getTime(), clock.now());

        clock.advance(1);
        const expired = await download(TEACHER);
        assert.equal(expired.status, 404);
        assert.equal(JSON.parse(expired.body).code, "NOT_FOUND");
    });

    it("accepts the id in upper case", async () => {
        assert.equal((await download(TEACHER, ready.id.toUpperCase())).status, 200);
    });

    for (const [name, session] of [
        ["another teacher", OTHER_TEACHER],
        ["a student", STUDENT],
        ["a student with the owner's id", { uid: TEACHER.uid, role: "A" }],
        ["an administrator", ADMIN],
        ["a request without a session", {}],
        ["a request without a session object", undefined],
    ]) {
        it(`answers 404 to ${name}, without recording a download`, async () => {
            const response = await download(session);
            assert.equal(response.status, 404);
            assert.equal(response.headers.get("content-disposition"), null);
            assert.equal(response.body.includes(PACKAGE), false);
            assert.equal(store.rows[0].downloadedAt, null);
        });
    }

    it("refuses an administrator impersonating the owner, as when asking for a package", async () => {
        const response = await download(IMPERSONATING_ADMIN);

        assert.equal(response.status, 403);
        assert.equal(JSON.parse(response.body).code, "IMPERSONATION_NOT_ALLOWED");
        assert.equal(store.rows[0].downloadedAt, null);
    });

    it("answers 404 for unknown and malformed ids and packages that are not ready", async () => {
        const inProgress = store.insert({ userId: TEACHER.uid, status: "processing" });
        const replaced = readyPackage(TEACHER.uid, { status: "expired" });
        const failed = store.insert({ userId: TEACHER.uid, status: "failed", errorCode: "X" });

        for (const id of [
            crypto.randomUUID(), "not-a-uuid", "..%2F..%2Fetc%2Fpasswd", inProgress.id, replaced.id, failed.id,
        ]) {
            assert.equal((await download(TEACHER, id)).status, 404, id);
        }
    });

    it("answers 404 when the file is not on disk or is a symbolic link", async () => {
        fs.rmSync(path.join(root, ready.filePath));
        assert.equal((await download(TEACHER)).status, 404);
        assert.equal(store.rows[0].downloadedAt, null);

        fs.writeFileSync(path.join(root, "elsewhere.zip"), PACKAGE);
        fs.symlinkSync(path.join(root, "elsewhere.zip"), path.join(root, ready.filePath));
        assert.equal((await download(TEACHER)).status, 404);
    });

    it("answers 500 with a code when the store fails", async () => {
        router = createTakeoutRouter({
            store: {
                async findDownloadable() {
                    throw new Error("database down");
                },
            },
            logger:      silentLogger,
            uploadsRoot: root,
        });

        const response = await download(TEACHER);
        assert.equal(response.status, 500);
        assert.equal(JSON.parse(response.body).code, "INTERNAL_ERROR");
    });

    it("names the file after the day the package was ready", () => {
        assert.equal(takeoutDownloadFileName({ readyAt: "2026-12-31T23:59:59.000Z" }), "ethicapp-takeout-2026-12-31.zip");
        assert.equal(takeoutDownloadFileName({ readyAt: null }), "ethicapp-takeout.zip");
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
