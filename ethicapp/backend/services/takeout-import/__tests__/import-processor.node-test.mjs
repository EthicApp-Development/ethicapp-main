// The takeout import processor (#1461) on an in-memory store and a temporary
// uploads root, with a stub pipeline: an import becomes completed with its
// summary or failed with a code, progress only moves forward and extends
// the lease, an import whose lease ended is run again, the package is
// deleted in both outcomes and when the account is forgotten, and the
// retention rules delete finished packages, old rows and orphaned files.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setImmediate } from "node:timers";

import {
    createTakeoutImportProcessor,
    importErrorCode,
    importErrorEntryPath,
    isOwnedImportFile,
} from "../import-processor.js";
import { takeoutImportPackagePath } from "../import-paths.js";
import {
    IMPORT_LEASE_MS,
    IMPORT_RECORD_RETENTION_MS,
    MAX_IN_PROGRESS_MS,
    ORPHAN_MIN_AGE_MS,
} from "../import-retention.js";
import { createClock, createInMemoryImportStore } from "./in-memory-import-store.mjs";

const silentLogger = { info() {}, warn() {}, error() {} };

const TEACHER = 5;
const OTHER_TEACHER = 6;

async function emptyPipeline() {
    return { summary: { cases: [], designs: [] } };
}

describe("takeout import processor (#1461)", () => {
    let root;
    let clock;
    let store;

    function makeProcessor(options = {}) {
        return createTakeoutImportProcessor({
            store,
            uploadsRoot: root,
            now:         clock.now,
            logger:      silentLogger,
            runImport:   emptyPipeline,
            ...options,
        });
    }

    // An uploaded import with its package on disk.
    function upload(userId = TEACHER, fields = {}) {
        const id = randomUUID();
        const relativePath = takeoutImportPackagePath(userId, id);
        fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
        fs.writeFileSync(path.join(root, relativePath), "package");
        return store.insert({ id, userId, filePath: relativePath, ...fields });
    }

    function rowOf(request) {
        return store.rows.find(row => row.id === request.id);
    }

    function onDisk(relativePath) {
        return fs.existsSync(path.join(root, relativePath));
    }

    function setAge(relativePath, ageMs) {
        const seconds = (clock.now() - ageMs) / 1000;
        fs.utimesSync(path.join(root, relativePath), seconds, seconds);
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-takeout-imports-"));
        clock = createClock();
        store = createInMemoryImportStore({ clock });
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("needs a pipeline", () => {
        assert.throws(() => createTakeoutImportProcessor({ store }), /runImport/);
    });

    it("runs the pipeline on the claimed import and completes it with its summary, then deletes the package", async () => {
        const request = upload();
        const jobs = [];
        const processor = makeProcessor({
            runImport: async (job) => {
                jobs.push(job);
                assert.equal(fs.readFileSync(job.packagePath, "utf8"), "package");
                return { summary: { cases: [{ title: "A case", outcome: "imported" }] } };
            },
        });

        const summary = await processor.processDue();

        assert.deepEqual(summary, { done: 1, retrying: 0, failed: 0 });
        assert.equal(jobs.length, 1);
        assert.equal(jobs[0].importRequest.id, request.id);
        assert.equal(jobs[0].importRequest.userId, TEACHER);
        assert.equal(jobs[0].importRequest.status, "processing");
        assert.equal(jobs[0].packagePath, path.join(root, "takeout-imports", String(TEACHER), `${request.id}.zip`));
        assert.equal(jobs[0].signal.aborted, false);
        const row = rowOf(request);
        assert.equal(row.status, "completed");
        assert.deepEqual(row.summary, { cases: [{ title: "A case", outcome: "imported" }] });
        assert.equal(row.errorCode, null);
        assert.equal(row.filePath, null);
        assert.equal(row.stage, "validating");
        assert.equal(onDisk(request.filePath), false);
        assert.equal(onDisk(`takeout-imports/${TEACHER}`), false);
        assert.equal(onDisk("takeout-imports"), true);
    });

    it("moves progress forward only, and extends the lease with every write", async () => {
        const request = upload();
        const seen = [];
        const processor = makeProcessor({
            runImport: async ({ reportProgress }) => {
                clock.advance(1000);
                assert.equal(await reportProgress({ stage: "cases", processedItems: 0, totalItems: 4 }), true);
                seen.push({ ...rowOf(request) });
                await reportProgress({ stage: "cases", processedItems: 2 });
                seen.push({ ...rowOf(request) });
                // A stage and a count that would go back are ignored.
                await reportProgress({ stage: "validating", processedItems: 1 });
                seen.push({ ...rowOf(request) });
                clock.advance(1000);
                await reportProgress({ stage: "designs", processedItems: 3 });
                seen.push({ ...rowOf(request) });
                await reportProgress({ stage: "finishing", processedItems: 4, totalItems: 4 });
                seen.push({ ...rowOf(request) });
                return { summary: null };
            },
        });

        await processor.processDue();

        assert.deepEqual(
            seen.map(row => [row.stage, row.processedItems, row.totalItems]),
            [["cases", 0, 4], ["cases", 2, 4], ["cases", 2, 4], ["designs", 3, 4], ["finishing", 4, 4]]
        );
        assert.equal(seen[0].nextAttemptAt.getTime(), clock.now() - 1000 + IMPORT_LEASE_MS);
        assert.equal(seen[3].nextAttemptAt.getTime(), clock.now() + IMPORT_LEASE_MS);
        for (let index = 1; index < seen.length; index += 1) {
            assert.ok(seen[index].processedItems >= seen[index - 1].processedItems);
        }
        assert.equal(rowOf(request).status, "completed");
        assert.equal(rowOf(request).summary, null);
    });

    it("refuses progress it cannot record: an unknown stage, or more items than the total", async () => {
        const request = upload();
        const processor = makeProcessor({
            runImport: async ({ reportProgress }) => {
                await assert.rejects(reportProgress({ stage: "activities" }), /Unknown takeout import stage/);
                await assert.rejects(reportProgress({ processedItems: 3, totalItems: 2 }), /cannot exceed/);
                await assert.rejects(reportProgress({ processedItems: -1 }), /non-negative/);
                return {};
            },
        });

        await processor.processDue();

        assert.equal(rowOf(request).status, "completed");
    });

    it("fails an import with the pipeline's code and entry path, and deletes the package", async () => {
        const request = upload();
        const processor = makeProcessor({
            runImport: async () => {
                throw Object.assign(new Error("Bad envelope"), {
                    code:      "INVALID_CASE_ENVELOPE",
                    entryPath: "cases/1b2c/case.json",
                });
            },
        });

        const summary = await processor.processDue();

        assert.deepEqual(summary, { done: 0, retrying: 0, failed: 1 });
        const row = rowOf(request);
        assert.equal(row.status, "failed");
        assert.equal(row.errorCode, "INVALID_CASE_ENVELOPE");
        assert.equal(row.errorEntryPath, "cases/1b2c/case.json");
        assert.equal(row.attempts, 1);
        assert.equal(row.filePath, null);
        assert.equal(onDisk(request.filePath), false);
    });

    it("records a stable code for errors without one, and no entry path it cannot keep", async () => {
        // The package reader's PackageReadError reports through toRecord().
        const readError = Object.assign(new Error("traversal"), {
            toRecord: () => ({ code: "INVALID_ENTRY_PATH", entryPath: "../etc/passwd" }),
        });
        const errors = [
            readError,
            Object.assign(new Error("control"), { code: "INVALID_JSON", entryPath: "cases/\u0000x" }),
            new Error("A message with document text"),
            Object.assign(new Error("gone"), { code: "ENOENT", syscall: "open", errno: -2 }),
            Object.assign(new Error("not listed"), { code: "ERR_STREAM_PREMATURE_CLOSE" }),
        ];
        const requests = errors.map((error, index) => upload(TEACHER + index));
        let next = 0;
        const processor = makeProcessor({
            runImport: async () => {
                throw errors[next++];
            },
        });

        await processor.processDue();

        assert.deepEqual(
            requests.map(request => [rowOf(request).errorCode, rowOf(request).errorEntryPath]),
            [
                ["INVALID_ENTRY_PATH", "../etc/passwd"],
                ["INVALID_JSON", null],
                ["IMPORT_FAILED", null],
                ["STORAGE_ERROR", null],
                ["IMPORT_FAILED", null],
            ]
        );
    });

    it("logs a failure with the teacher's next step and the error's own code, never its message", async () => {
        const lines = [];
        const logger = {
            info() {},
            warn:  (...args) => lines.push(["warn", args.join(" ")]),
            error: (...args) => lines.push(["error", args.join(" ")]),
        };
        const request = upload();
        const processor = makeProcessor({
            logger,
            runImport: async () => {
                throw Object.assign(new Error("disk full while writing El caso"), {
                    code: "ENOSPC", syscall: "write", errno: -28,
                });
            },
        });

        await processor.processDue();

        assert.equal(rowOf(request).errorCode, "STORAGE_ERROR");
        assert.deepEqual(lines, [
            ["warn", `[takeout-import] Import ${request.id} failed: STORAGE_ERROR (ENOSPC).`],
            ["error", `[takeout-import] Import ${request.id} failed with STORAGE_ERROR; `
                + "the teacher may upload the package again."],
        ]);
    });

    it("fails an import whose package is missing, without running the pipeline", async () => {
        const request = upload();
        fs.rmSync(path.join(root, request.filePath));
        let ran = false;
        const processor = makeProcessor({ runImport: async () => { ran = true; } });

        await processor.processDue();

        assert.equal(ran, false);
        assert.equal(rowOf(request).status, "failed");
        assert.equal(rowOf(request).errorCode, "PACKAGE_MISSING");
    });

    it("fails an import in progress for too long, and deletes its package", async () => {
        const request = upload();
        clock.advance(MAX_IN_PROGRESS_MS + 1);
        let ran = false;
        const processor = makeProcessor({ runImport: async () => { ran = true; } });

        await processor.processDue();

        assert.equal(ran, false);
        assert.equal(rowOf(request).errorCode, "IMPORT_TIMED_OUT");
        assert.equal(onDisk(request.filePath), false);
    });

    it("runs an import again from the start once the lease of a claim that died ends", async () => {
        const request = upload();
        // Another process claimed it and died.
        await store.claimDue({ limit: 1, leaseMs: IMPORT_LEASE_MS, userId: null });
        let runs = 0;
        const processor = makeProcessor({ runImport: async () => { runs += 1; return {}; } });

        await processor.processDue();
        assert.equal(runs, 0);
        assert.equal(rowOf(request).status, "processing");

        clock.advance(IMPORT_LEASE_MS);
        await processor.processDue();

        assert.equal(runs, 1);
        assert.equal(rowOf(request).status, "completed");
        assert.equal(onDisk(request.filePath), false);
    });

    it("keeps the package when the outcome cannot be recorded, and completes the import on its next claim", async () => {
        const request = upload();
        const markDone = store.markDone;
        store.markDone = async () => {
            throw new Error("connection lost");
        };
        const processor = makeProcessor();

        await processor.processDue();

        assert.equal(rowOf(request).status, "processing");
        assert.equal(onDisk(request.filePath), true);

        store.markDone = markDone;
        clock.advance(IMPORT_LEASE_MS);
        await processor.processDue();

        assert.equal(rowOf(request).status, "completed");
        assert.equal(onDisk(request.filePath), false);
    });

    it("stops the pipeline and deletes the package when the account is forgotten mid-import", async () => {
        const request = upload();
        let signal;
        const processor = makeProcessor({
            runImport: async (job) => {
                signal = job.signal;
                store.deleteUser(TEACHER);
                const stillProcessing = await job.reportProgress({ stage: "cases", processedItems: 1, totalItems: 2 });
                assert.equal(stillProcessing, false);
                job.signal.throwIfAborted();
                return {};
            },
        });

        const summary = await processor.processDue();

        assert.equal(signal.aborted, true);
        assert.deepEqual(summary, { done: 0, retrying: 0, failed: 1 });
        assert.equal(rowOf(request), undefined);
        assert.equal(onDisk(request.filePath), false);
    });

    it("runs one import at a time", async () => {
        upload(TEACHER);
        upload(OTHER_TEACHER);
        let active = 0;
        let maxActive = 0;
        const processor = makeProcessor({
            runImport: async () => {
                active += 1;
                maxActive = Math.max(maxActive, active);
                await new Promise(resolve => setImmediate(resolve));
                active -= 1;
                return {};
            },
        });

        const summary = await processor.processDue();

        assert.equal(summary.done, 2);
        assert.equal(maxActive, 1);
    });

    it("deletes the packages finished imports left behind and the rows past their retention", async () => {
        const leftBehind = upload(TEACHER, { status: "completed", finishedAt: new Date(clock.now()) });
        const old = store.insert({
            id:         randomUUID(), userId:     OTHER_TEACHER, status:     "failed", errorCode:  "IMPORT_FAILED",
            filePath:   null, finishedAt: new Date(clock.now() - IMPORT_RECORD_RETENTION_MS),
        });
        const recent = store.insert({
            id:         randomUUID(), userId:     OTHER_TEACHER, status:     "completed",
            filePath:   null, finishedAt: new Date(clock.now() - IMPORT_RECORD_RETENTION_MS + 1),
        });
        const processor = makeProcessor();

        await processor.processDue();

        assert.equal(onDisk(leftBehind.filePath), false);
        assert.equal(rowOf(leftBehind).filePath, null);
        assert.equal(rowOf(old), undefined);
        assert.ok(rowOf(recent));
    });

    it("sweeps orphaned files: old partial uploads and packages no import names", async () => {
        const owned = upload(TEACHER);
        const files = {
            oldPartial:   `takeout-imports/${TEACHER}/${randomUUID()}.zip.partial`,
            freshPartial: `takeout-imports/${TEACHER}/${randomUUID()}.zip.partial`,
            oldOrphan:    `takeout-imports/${OTHER_TEACHER}/${randomUUID()}.zip`,
            freshOrphan:  `takeout-imports/${OTHER_TEACHER}/${randomUUID()}.zip`,
            other:        `takeout-imports/${OTHER_TEACHER}/notes.txt`,
        };
        for (const relativePath of Object.values(files)) {
            fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
            fs.writeFileSync(path.join(root, relativePath), "x");
        }
        setAge(owned.filePath, ORPHAN_MIN_AGE_MS * 2);
        setAge(files.oldPartial, ORPHAN_MIN_AGE_MS);
        setAge(files.freshPartial, ORPHAN_MIN_AGE_MS - 1000);
        setAge(files.oldOrphan, ORPHAN_MIN_AGE_MS);
        setAge(files.freshOrphan, 0);
        setAge(files.other, ORPHAN_MIN_AGE_MS * 2);
        // The import is not due, so the processing only sweeps.
        rowOf(owned).nextAttemptAt = new Date(clock.now() + 60000);
        const processor = makeProcessor();

        await processor.processDue();

        assert.equal(onDisk(owned.filePath), true);
        assert.equal(onDisk(files.oldPartial), false);
        assert.equal(onDisk(files.freshPartial), true);
        assert.equal(onDisk(files.oldOrphan), false);
        assert.equal(onDisk(files.freshOrphan), true);
        assert.equal(onDisk(files.other), true);
    });
});

describe("takeout import errors and file ownership (#1461)", () => {
    it("keeps listed codes, and turns system errors into STORAGE_ERROR and others into IMPORT_FAILED", () => {
        const withCode = (code, extra = {}) => Object.assign(new Error("x"), { code, ...extra });
        assert.equal(importErrorCode(withCode("PACKAGE_TOO_LARGE")), "PACKAGE_TOO_LARGE");
        assert.equal(importErrorCode(withCode("TEACHER_ACCOUNT_UNAVAILABLE")), "TEACHER_ACCOUNT_UNAVAILABLE");
        assert.equal(importErrorCode(withCode("IMPORT_CANCELLED")), "IMPORT_CANCELLED");
        assert.equal(importErrorCode(withCode("not-a-code")), "IMPORT_FAILED");
        assert.equal(importErrorCode(withCode("23505")), "IMPORT_FAILED");
        // Upper case, but not listed: a PostgreSQL or Node code.
        assert.equal(importErrorCode(withCode("XX000")), "IMPORT_FAILED");
        assert.equal(importErrorCode(withCode("ERR_STREAM_PREMATURE_CLOSE")), "IMPORT_FAILED");
        assert.equal(importErrorCode(withCode("EACCES", { syscall: "open" })), "STORAGE_ERROR");
        assert.equal(importErrorCode(withCode("ENOSPC", { syscall: "write", errno: -28 })), "STORAGE_ERROR");
        assert.equal(importErrorCode(Object.assign(new Error("x"), { errno: -1 })), "STORAGE_ERROR");
        assert.equal(importErrorCode(null), "IMPORT_FAILED");
    });

    it("keeps an entry path only in printable ASCII of at most 255 characters", () => {
        for (const entryPath of [
            "designs/abc/design.json", "manifest.json", "../manifest.json", "cases\\x", "cases/a b", "a".repeat(255),
        ]) {
            assert.equal(importErrorEntryPath({ entryPath }), entryPath);
        }
        for (const entryPath of ["a".repeat(256), "cases/\u00e9.json", "cases/\nx", "cases/\u007f", 42, "", null]) {
            assert.equal(importErrorEntryPath({ entryPath }), null, String(entryPath));
        }
        const record = { toRecord: () => ({ code: "ENTRY_NOT_IN_MANIFEST", entryPath: "extra.bin" }) };
        assert.equal(importErrorEntryPath(record), "extra.bin");
        assert.equal(importErrorCode(record), "ENTRY_NOT_IN_MANIFEST");
        assert.equal(importErrorCode({ toRecord: () => { throw new Error("broken"); } }), "IMPORT_FAILED");
    });

    it("owns a package only while its import names it, and never a partial upload", () => {
        const id = randomUUID();
        const owner = { id, userId: 5, status: "processing", filePath: `takeout-imports/5/${id}.zip` };
        assert.equal(isOwnedImportFile({ userId: 5, requestId: id, partial: false }, owner), true);
        assert.equal(isOwnedImportFile({ userId: 5, requestId: id, partial: true }, owner), false);
        assert.equal(isOwnedImportFile({ userId: 6, requestId: id, partial: false }, owner), false);
        assert.equal(isOwnedImportFile({ userId: 5, requestId: id, partial: false }, { ...owner, filePath: null }), false);
        assert.equal(isOwnedImportFile({ userId: 5, requestId: id, partial: false }, undefined), false);
    });
});
