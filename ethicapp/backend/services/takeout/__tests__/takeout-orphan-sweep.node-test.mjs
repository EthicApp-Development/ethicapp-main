// The sweep of orphaned takeout files (#1302) on an in-memory store and a
// temporary uploads root: which partial files and packages it deletes, which
// it keeps (requests in progress, packages a request names, recent files,
// anything not named like a takeout file, symbolic links), the folders it
// removes, and how often the processor runs it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { createOrphanSweep, isOwnedTakeoutFile } from "../takeout-orphan-sweep.js";
import { createTakeoutProcessor } from "../takeout-processor.js";
import { FIND_FILE_OWNERS_SQL, TakeoutRequestsStore } from "../takeout-requests.store.js";
import {
    ORPHAN_MIN_AGE_MS,
    ORPHAN_SWEEP_INTERVAL_MS,
    PACKAGE_RETENTION_MS,
} from "../takeout-retention.js";
import { createClock, createInMemoryTakeoutStore } from "./in-memory-takeout-store.mjs";

const silentLogger = { info() {}, warn() {}, error() {} };
const TEACHER = 5;
const OTHER_TEACHER = 6;
const HOUR_MS = 60 * 60 * 1000;

describe("orphaned takeout file sweep (#1302)", () => {
    let root;
    let clock;
    let store;
    let sweep;

    // A file under takeouts/<user>/, modified `ageMs` before the clock's now.
    function writeFile(userId, name, ageMs = HOUR_MS) {
        const filePath = path.join(root, "takeouts", String(userId), name);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, "bytes");
        const time = new Date(clock.now() - ageMs);
        fs.utimesSync(filePath, time, time);
        return filePath;
    }

    function request(userId, fields = {}) {
        return store.insert({ userId, ...fields });
    }

    function ready(userId, fields = {}) {
        const id = randomUUID();
        return request(userId, {
            id,
            status:    "ready",
            filePath:  `takeouts/${userId}/${id}.zip`,
            sizeBytes: 5,
            readyAt:   new Date(clock.now()),
            expiresAt: new Date(clock.now() + PACKAGE_RETENTION_MS),
            ...fields,
        });
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-takeout-sweep-"));
        clock = createClock(Date.now());
        store = createInMemoryTakeoutStore({ clock });
        sweep = createOrphanSweep({ store, uploadsRoot: root, now: clock.now, logger: silentLogger });
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("deletes partial files unless their request is processing under a live lease", async () => {
        const live = request(TEACHER, { status: "processing", nextAttemptAt: new Date(clock.now() + HOUR_MS) });
        const keptPartial = writeFile(TEACHER, `${live.id}.zip.partial`);
        const deadLease = request(OTHER_TEACHER, { status: "processing", nextAttemptAt: new Date(clock.now() - 1) });
        const failed = request(OTHER_TEACHER, { status: "failed", errorCode: "X" });
        const requested = request(OTHER_TEACHER);
        const removed = [
            writeFile(OTHER_TEACHER, `${randomUUID()}.zip.partial`), // its request is gone
            writeFile(OTHER_TEACHER, `${deadLease.id}.zip.partial`),
            writeFile(OTHER_TEACHER, `${failed.id}.zip.partial`),
            writeFile(OTHER_TEACHER, `${requested.id}.zip.partial`),
            writeFile(OTHER_TEACHER, `${ready(OTHER_TEACHER).id}.zip.partial`),
        ];

        assert.deepEqual(await sweep(), { deleted: removed.length });

        assert.equal(fs.existsSync(keptPartial), true);
        for (const filePath of removed) {
            assert.equal(fs.existsSync(filePath), false, filePath);
        }
    });

    it("keeps packages a request names or a request in progress owns, and deletes the rest", async () => {
        const named = ready(TEACHER);
        const expiredNotYetDeleted = ready(TEACHER, { status: "expired" });
        const processing = request(TEACHER, { status: "processing", nextAttemptAt: new Date(clock.now() - 1) });
        const kept = [
            writeFile(TEACHER, `${named.id}.zip`),
            writeFile(TEACHER, `${expiredNotYetDeleted.id}.zip`),
            // Renamed into place, not yet recorded.
            writeFile(TEACHER, `${processing.id}.zip`),
        ];
        const failed = request(TEACHER, { status: "failed", errorCode: "X" });
        const expiredAndCleared = ready(TEACHER, { status: "expired", filePath: null });
        const removed = [
            writeFile(TEACHER, `${randomUUID()}.zip`), // its request is gone
            writeFile(TEACHER, `${failed.id}.zip`),
            writeFile(TEACHER, `${expiredAndCleared.id}.zip`),
            // Another user's request: not that request's path.
            writeFile(OTHER_TEACHER, `${named.id}.zip`),
        ];

        assert.deepEqual(await sweep(), { deleted: removed.length });

        for (const filePath of kept) {
            assert.equal(fs.existsSync(filePath), true, filePath);
        }
        for (const filePath of removed) {
            assert.equal(fs.existsSync(filePath), false, filePath);
        }
    });

    it("leaves files modified less than the minimum age ago", async () => {
        const recent = writeFile(TEACHER, `${randomUUID()}.zip.partial`, ORPHAN_MIN_AGE_MS - 1000);
        const old = writeFile(TEACHER, `${randomUUID()}.zip.partial`, ORPHAN_MIN_AGE_MS + 1000);

        await sweep();

        assert.equal(fs.existsSync(recent), true);
        assert.equal(fs.existsSync(old), false);
    });

    it("leaves alone what is not named like a takeout file, links and their targets", async () => {
        const outside = path.join(root, "outside.zip");
        fs.writeFileSync(outside, "keep");
        const orphanId = randomUUID();
        const others = [
            writeFile(TEACHER, "notes.txt"),
            writeFile(TEACHER, `${orphanId.toUpperCase()}.zip`),
            writeFile(TEACHER, `${orphanId}.zip.partial.bak`),
            writeFile(TEACHER, `x${orphanId}.zip`),
        ];
        const link = path.join(root, "takeouts", String(TEACHER), `${randomUUID()}.zip`);
        fs.symlinkSync(outside, link);
        fs.mkdirSync(path.join(root, "takeouts", String(TEACHER), `${randomUUID()}.zip`));
        fs.mkdirSync(path.join(root, "takeouts", "not-a-user"), { recursive: true });
        fs.writeFileSync(path.join(root, "takeouts", "not-a-user", `${randomUUID()}.zip`), "x");
        fs.symlinkSync(path.join(root, "takeouts", String(TEACHER)), path.join(root, "takeouts", "99"));

        assert.deepEqual(await sweep(), { deleted: 0 });

        for (const filePath of [...others, outside]) {
            assert.equal(fs.existsSync(filePath), true, filePath);
        }
        assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
        assert.equal(fs.lstatSync(path.join(root, "takeouts", "99")).isSymbolicLink(), true);
    });

    it("removes an emptied folder, but not the folder of a user with a request in progress", async () => {
        writeFile(TEACHER, `${randomUUID()}.zip.partial`);
        fs.mkdirSync(path.join(root, "takeouts", String(OTHER_TEACHER)), { recursive: true });
        request(OTHER_TEACHER, { status: "processing", nextAttemptAt: new Date(clock.now() + HOUR_MS) });

        await sweep();

        assert.equal(fs.existsSync(path.join(root, "takeouts", String(TEACHER))), false);
        assert.equal(fs.existsSync(path.join(root, "takeouts", String(OTHER_TEACHER))), true);
    });

    it("reads every request it needs in one query, and none without folders", async () => {
        const calls = [];
        const counting = {
            async findFileOwners(...args) {
                calls.push(args);
                return store.findFileOwners(...args);
            },
        };
        const counted = createOrphanSweep({ store: counting, uploadsRoot: root, now: clock.now, logger: silentLogger });

        assert.deepEqual(await counted(), { deleted: 0 });
        assert.equal(calls.length, 0);

        const first = randomUUID();
        writeFile(TEACHER, `${first}.zip`);
        writeFile(TEACHER, `${first}.zip.partial`);
        writeFile(OTHER_TEACHER, `${first}.zip`);
        await counted();

        assert.equal(calls.length, 1);
        assert.deepEqual(calls[0][0], [first]);
        assert.deepEqual(calls[0][1].sort(), [TEACHER, OTHER_TEACHER]);
    });

    it("tells which files a request owns", () => {
        const file = { userId: TEACHER, requestId: "r", partial: false };
        assert.equal(isOwnedTakeoutFile(file, undefined), false);
        assert.equal(isOwnedTakeoutFile(file, { userId: TEACHER, status: "ready", filePath: `takeouts/${TEACHER}/r.zip` }), true);
        assert.equal(isOwnedTakeoutFile(file, { userId: OTHER_TEACHER, status: "ready", filePath: `takeouts/${TEACHER}/r.zip` }), false);
        assert.equal(isOwnedTakeoutFile(file, { userId: TEACHER, status: "requested", filePath: null }), true);
        assert.equal(isOwnedTakeoutFile({ ...file, partial: true }, { userId: TEACHER, status: "processing", leaseLive: false }), false);
        assert.equal(isOwnedTakeoutFile({ ...file, partial: true }, { userId: TEACHER, status: "processing", leaseLive: true }), true);
    });

    it("is run by the processor at most once per interval, and its failure stops nothing", async () => {
        let sweeps = 0;
        const failingOnce = {
            ...store,
            async findFileOwners(...args) {
                sweeps += 1;
                if (sweeps === 1) {
                    throw new Error("database down");
                }
                return store.findFileOwners(...args);
            },
        };
        writeFile(TEACHER, `${randomUUID()}.zip.partial`);
        const processor = createTakeoutProcessor({
            store:        failingOnce,
            uploadsRoot:  root,
            now:          clock.now,
            logger:       silentLogger,
            buildPackage: async ({ outputPath }) => fs.writeFileSync(outputPath, "zip"),
        });
        const { request: next } = await store.createOrGetInProgress(OTHER_TEACHER);

        await processor.processDue();
        assert.equal(sweeps, 1);
        assert.equal(store.rows.find(row => row.id === next.id).status, "ready");

        clock.advance(ORPHAN_SWEEP_INTERVAL_MS - 1);
        await processor.processDue();
        assert.equal(sweeps, 1);

        clock.advance(1);
        await processor.processDue();
        assert.equal(sweeps, 2);
        assert.equal(fs.existsSync(path.join(root, "takeouts", String(TEACHER))), false);
    });
});

describe("takeout file owners query (#1302)", () => {
    it("reads the named requests and the users' requests in progress", async () => {
        const calls = [];
        const store = new TakeoutRequestsStore({
            dbQuery: async (sql, params) => {
                calls.push({ sql, params });
                return [{
                    id:         "r",
                    user_id:    "5",
                    status:     "processing",
                    file_path:  null,
                    lease_live: true,
                }];
            },
        });

        assert.deepEqual(await store.findFileOwners([], []), []);
        assert.equal(calls.length, 0);
        assert.deepEqual(await store.findFileOwners(["r"], [5]), [{
            id: "r", userId: 5, status: "processing", filePath: null, leaseLive: true,
        }]);
        assert.equal(calls[0].sql, FIND_FILE_OWNERS_SQL);
        assert.deepEqual(calls[0].params, [["r"], [5]]);
        assert.match(calls[0].sql, /next_attempt_at > now\(\) AS lease_live/);
    });
});
