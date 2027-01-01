// The takeout processor (#1299) on an in-memory store and a temporary
// uploads root: a request becomes ready with its package or failed with a
// code, a request whose lease ended is built again, packages are built one at
// a time, and the retention rules delete expired and replaced packages.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setImmediate } from "node:timers";

import { createTakeoutProcessor, takeoutErrorCode } from "../takeout-processor.js";
import { resolveTakeoutPackagePath, takeoutPackagePath } from "../takeout-paths.js";
import {
    BUILD_LEASE_MS,
    MAX_IN_PROGRESS_MS,
    PACKAGE_RETENTION_MS,
    PACKAGES_PER_BATCH,
} from "../takeout-retention.js";
import { createClock, createInMemoryTakeoutStore } from "./in-memory-takeout-store.mjs";

const silentLogger = { info() {}, warn() {}, error() {} };

// The package a fake builder writes; the assembly has tests of its own
// (takeout-package-builder.node-test.mjs).
const FAKE_PACKAGE = Buffer.from("fake takeout package");

async function writeFakePackage({ outputPath }) {
    fs.writeFileSync(outputPath, FAKE_PACKAGE);
}

const TEACHER = 5;
const OTHER_TEACHER = 6;

describe("takeout processor (#1299)", () => {
    let root;
    let clock;
    let store;

    function makeProcessor(options = {}) {
        return createTakeoutProcessor({
            store,
            uploadsRoot:  root,
            now:          clock.now,
            logger:       silentLogger,
            buildPackage: writeFakePackage,
            ...options,
        });
    }

    function packageExists(request) {
        return fs.existsSync(path.join(root, takeoutPackagePath(request.userId, request.id)));
    }

    function rowOf(request) {
        return store.rows.find(row => row.id === request.id);
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-takeouts-"));
        clock = createClock();
        store = createInMemoryTakeoutStore({ clock });
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("builds a requested package and marks it ready with its path and size", async () => {
        const { request } = await store.createOrGetInProgress(TEACHER);
        const processor = makeProcessor();

        const summary = await processor.processDue();

        assert.deepEqual(summary, { done: 1, retrying: 0, failed: 0 });
        const row = rowOf(request);
        assert.equal(row.status, "ready");
        assert.equal(row.filePath, `takeouts/${TEACHER}/${request.id}.zip`);
        assert.equal(row.sizeBytes, FAKE_PACKAGE.length);
        assert.equal(row.expiresAt.getTime() - row.readyAt.getTime(), PACKAGE_RETENTION_MS);
        assert.deepEqual(fs.readFileSync(path.join(root, row.filePath)), FAKE_PACKAGE);
        assert.equal(fs.existsSync(path.join(root, `${row.filePath}.partial`)), false);
    });

    it("passes the claimed request and a partial path to the package builder", async () => {
        const { request } = await store.createOrGetInProgress(TEACHER);
        const jobs = [];
        const processor = makeProcessor({
            buildPackage: async (job) => {
                jobs.push(job);
                fs.writeFileSync(job.outputPath, "package");
            },
        });

        await processor.processDue();

        assert.equal(jobs.length, 1);
        assert.equal(jobs[0].request.id, request.id);
        assert.equal(jobs[0].request.userId, TEACHER);
        assert.equal(jobs[0].request.status, "processing");
        assert.equal(jobs[0].outputPath, path.join(root, "takeouts", String(TEACHER), `${request.id}.zip.partial`));
        assert.equal(rowOf(request).sizeBytes, "package".length);
    });

    it("fails a request whose build fails, with the builder's code and without a file", async () => {
        const { request } = await store.createOrGetInProgress(TEACHER);
        const processor = makeProcessor({
            buildPackage: async ({ outputPath }) => {
                fs.writeFileSync(outputPath, "half a package");
                throw Object.assign(new Error("No builder yet"), { code: "PACKAGE_BUILDER_UNAVAILABLE" });
            },
        });

        const summary = await processor.processDue();

        assert.deepEqual(summary, { done: 0, retrying: 0, failed: 1 });
        assert.equal(rowOf(request).status, "failed");
        assert.equal(rowOf(request).errorCode, "PACKAGE_BUILDER_UNAVAILABLE");
        assert.equal(fs.existsSync(path.join(root, "takeouts", String(TEACHER))), false);
    });

    it("records file system errors and uncoded errors with codes of their own", async () => {
        const first = (await store.createOrGetInProgress(TEACHER)).request;
        const second = (await store.createOrGetInProgress(OTHER_TEACHER)).request;
        const errors = new Map([
            [first.id, Object.assign(new Error("denied"), { code: "EACCES", errno: -13, syscall: "open" })],
            [second.id, new Error("something broke")],
        ]);
        const processor = makeProcessor({
            buildPackage: async ({ request }) => {
                throw errors.get(request.id);
            },
        });

        await processor.processDue();

        assert.equal(rowOf(first).errorCode, "FS_EACCES");
        assert.equal(rowOf(second).errorCode, "PACKAGE_BUILD_FAILED");
        assert.equal(takeoutErrorCode({ code: "not a code" }), "PACKAGE_BUILD_FAILED");
    });

    it("builds again a request whose lease ended after its process died mid-build", async () => {
        const { request } = await store.createOrGetInProgress(TEACHER);
        // Another process claims it, then dies without recording an outcome.
        const claimed = await store.claimDue({ limit: 1, leaseMs: BUILD_LEASE_MS });
        assert.equal(claimed.length, 1);
        const processor = makeProcessor();

        assert.deepEqual(await processor.processDue(), { done: 0, retrying: 0, failed: 0 });
        assert.equal(rowOf(request).status, "processing");

        clock.advance(BUILD_LEASE_MS);
        assert.deepEqual(await processor.processDue(), { done: 1, retrying: 0, failed: 0 });
        assert.equal(rowOf(request).status, "ready");
        assert.equal(packageExists(request), true);
    });

    it("fails a request in progress for too long instead of building it again", async () => {
        const { request } = await store.createOrGetInProgress(TEACHER);
        await store.claimDue({ limit: 1, leaseMs: BUILD_LEASE_MS });
        clock.advance(MAX_IN_PROGRESS_MS + 1);
        let built = false;
        const processor = makeProcessor({ buildPackage: async () => { built = true; } });

        await processor.processDue();

        assert.equal(built, false);
        assert.equal(rowOf(request).status, "failed");
        assert.equal(rowOf(request).errorCode, "REQUEST_TIMED_OUT");
    });

    it("builds one package at a time", async () => {
        assert.equal(PACKAGES_PER_BATCH, 1);
        for (const userId of [TEACHER, OTHER_TEACHER, 7]) {
            await store.createOrGetInProgress(userId);
        }
        let running = 0;
        let maxRunning = 0;
        const processor = makeProcessor({
            buildPackage: async ({ outputPath }) => {
                running += 1;
                maxRunning = Math.max(maxRunning, running);
                await new Promise(resolve => setImmediate(resolve));
                fs.writeFileSync(outputPath, "x");
                running -= 1;
            },
        });

        assert.deepEqual(await processor.processDue(), { done: 3, retrying: 0, failed: 0 });
        assert.equal(maxRunning, 1);
    });

    it("leaves no file when the request is gone before its build is recorded", async () => {
        const { request } = await store.createOrGetInProgress(TEACHER);
        const processor = makeProcessor({
            buildPackage: async ({ outputPath }) => {
                fs.writeFileSync(outputPath, "x");
                // The account is deleted, and its requests with it.
                store.rows.splice(store.rows.indexOf(rowOf(request)), 1);
            },
        });

        await processor.processDue();

        assert.equal(packageExists(request), false);
        assert.equal(fs.existsSync(path.join(root, "takeouts", String(TEACHER))), false);
    });

    it("leaves no file when the request is marked expired while its package is built", async () => {
        // Forgetting an account (#1304) may mark its requests expired instead
        // of deleting them; markDone then records nothing.
        const { request } = await store.createOrGetInProgress(TEACHER);
        const processor = makeProcessor({
            buildPackage: async ({ outputPath }) => {
                fs.writeFileSync(outputPath, FAKE_PACKAGE);
                rowOf(request).status = "expired";
            },
        });

        await processor.processDue();

        assert.equal(rowOf(request).status, "expired");
        assert.equal(rowOf(request).filePath, null);
        assert.equal(packageExists(request), false);
        assert.equal(fs.existsSync(path.join(root, `${takeoutPackagePath(TEACHER, request.id)}.partial`)), false);
        assert.equal(fs.existsSync(path.join(root, "takeouts", String(TEACHER))), false);
    });

    it("expires packages past their download period and deletes their files", async () => {
        const { request } = await store.createOrGetInProgress(TEACHER);
        const processor = makeProcessor();
        await processor.processDue();
        assert.equal(packageExists(request), true);

        clock.advance(PACKAGE_RETENTION_MS - 1);
        await processor.processDue();
        assert.equal(rowOf(request).status, "ready");
        assert.equal(packageExists(request), true);

        clock.advance(1);
        await processor.processDue();
        assert.equal(rowOf(request).status, "expired");
        assert.equal(rowOf(request).filePath, null);
        assert.equal(packageExists(request), false);
        assert.equal(fs.existsSync(path.join(root, "takeouts", String(TEACHER))), false);
    });

    it("deletes the package a new request replaces before building the new one", async () => {
        const first = (await store.createOrGetInProgress(TEACHER)).request;
        const otherTeachers = (await store.createOrGetInProgress(OTHER_TEACHER)).request;
        const processor = makeProcessor();
        await processor.processDue();

        const second = (await store.createOrGetInProgress(TEACHER)).request;
        assert.notEqual(second.id, first.id);
        assert.equal(rowOf(first).status, "expired");

        await processor.processDue();

        assert.equal(packageExists(first), false);
        assert.equal(rowOf(first).filePath, null);
        assert.equal(rowOf(second).status, "ready");
        assert.equal(packageExists(second), true);
        assert.equal(rowOf(otherTeachers).status, "ready");
        assert.equal(packageExists(otherTeachers), true);
    });

    it("keeps processing new requests when an expired file cannot be deleted", async () => {
        store.insert({
            userId:    TEACHER,
            status:    "expired",
            filePath:  takeoutPackagePath(TEACHER, "00000000-0000-4000-8000-000000000000"),
            sizeBytes: 1,
            readyAt:   new Date(clock.now() - PACKAGE_RETENTION_MS - 1),
            expiresAt: new Date(clock.now() - 1),
        });
        const { request } = await store.createOrGetInProgress(OTHER_TEACHER);
        const failingRm = {
            ...fs.promises,
            rm: async (target, options) => {
                if (target.includes("00000000-0000-4000-8000-000000000000")) {
                    throw Object.assign(new Error("busy"), { code: "EBUSY" });
                }
                return fs.promises.rm(target, options);
            },
        };
        const processor = makeProcessor({ fileSystem: failingRm });

        await processor.processDue();

        assert.equal(rowOf(request).status, "ready");
        assert.notEqual(store.rows[0].filePath, null);
    });
});

describe("takeout package paths (#1299)", () => {
    const requestId = "3f2b8f8e-4b1a-4c55-9f8e-0d5c3a1b2c3d";

    it("places a package under takeouts/<user_id>/<request_id>.zip", () => {
        assert.equal(takeoutPackagePath(12, requestId), `takeouts/12/${requestId}.zip`);
        assert.equal(
            resolveTakeoutPackagePath("/srv/uploads", `takeouts/12/${requestId}.zip`),
            `/srv/uploads/takeouts/12/${requestId}.zip`
        );
    });

    it("refuses anything else", () => {
        assert.throws(() => takeoutPackagePath(0, requestId), TypeError);
        assert.throws(() => takeoutPackagePath("12/..", requestId), TypeError);
        assert.throws(() => takeoutPackagePath(12, "../../etc/passwd"), TypeError);
        for (const candidate of [
            `takeouts/12/${requestId}.zip.partial`,
            `takeouts/../12/${requestId}.zip`,
            `cases/12/${requestId}.zip`,
            `/takeouts/12/${requestId}.zip`,
            "takeouts/12/------------------------------------.zip",
            null,
        ]) {
            assert.equal(resolveTakeoutPackagePath("/srv/uploads", candidate), null, String(candidate));
        }
    });
});
