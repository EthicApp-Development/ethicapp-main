// The takeout import API (#1465, epic #1460) on an in-memory Express app,
// with the real upload middleware and intake on a temporary uploads root and
// the in-memory import store: POST /takeout/imports stores a package and
// answers 202, refuses each case with its status and code (an impersonation
// before anything is written), and never acts on another account;
// GET /takeout/imports/latest shows the teacher's latest import in each
// status, with the size limit, and never another account's.
/* global fetch, FormData */
import assert from "node:assert/strict";
import { Blob } from "node:buffer";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { createTakeoutImportsRouter, takeoutImportView } from "../takeout-imports.js";
import { buildImportSummary, caseSummaryEntry, designSummaryEntry } from "../../services/takeout-import/import-summary.js";
import { createClock, createInMemoryImportStore } from "../../services/takeout-import/__tests__/in-memory-import-store.mjs";

const silentLogger = { info() {}, warn() {}, error() {} };
const MAX_BYTES = 64;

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

const IDS = [
    "0b5a1c9e-1111-4a2b-8c3d-000000000001",
    "0b5a1c9e-1111-4a2b-8c3d-000000000002",
    "0b5a1c9e-1111-4a2b-8c3d-000000000003",
];

const VIEW_KEYS = [
    "errorCode", "errorEntryPath", "finishedAt", "id", "processedItems", "sizeBytes", "stage", "status",
    "summary", "totalItems", "uploadedAt",
];

function packageForm(content = "PK zip bytes", { field = "package", name = "takeout.zip", type = "application/zip" } = {}) {
    const form = new FormData();
    form.append(field, new Blob([content], { type }), name);
    return form;
}

describe("takeout import API (#1465)", () => {
    let root;
    let clock;
    let store;
    let session;
    let generatedIds;
    let baseUrl;
    let server;

    function listFiles() {
        const directory = path.join(root, "takeout-imports");
        if (!fs.existsSync(directory)) {
            return [];
        }
        return fs.readdirSync(directory, { recursive: true })
            .filter(entry => fs.statSync(path.join(directory, entry)).isFile())
            .sort();
    }

    async function start(routerStore = store) {
        const app = express();
        app.use(express.json());
        app.use((req, res, next) => {
            req.session = session === null ? {} : { ...session };
            next();
        });
        app.use(createTakeoutImportsRouter({
            store:       routerStore,
            uploadsRoot: root,
            maxBytes:    MAX_BYTES,
            generateId:  () => {
                const id = IDS[generatedIds.length];
                generatedIds.push(id);
                return id;
            },
            logger: silentLogger,
        }));
        server = app.listen(0, "127.0.0.1");
        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    }

    async function post(body = packageForm(), init = {}) {
        const response = await fetch(`${baseUrl}/takeout/imports`, { method: "POST", body, ...init });
        return { status: response.status, body: await response.json() };
    }

    async function latest() {
        const response = await fetch(`${baseUrl}/takeout/imports/latest`);
        return {
            status:       response.status,
            cacheControl: response.headers.get("cache-control"),
            body:         await response.json(),
        };
    }

    beforeEach(async () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-import-api-"));
        clock = createClock();
        store = createInMemoryImportStore({ clock });
        session = TEACHER;
        generatedIds = [];
        await start();
    });

    afterEach(async () => {
        await new Promise((resolve, reject) => {
            server.close(error => (error ? reject(error) : resolve()));
        });
        fs.rmSync(root, { recursive: true, force: true });
    });

    describe("POST /takeout/imports", () => {
        it("stores the package and answers 202 with the import", async () => {
            const response = await post();

            assert.equal(response.status, 202);
            assert.deepEqual(response.body, {
                import: {
                    id:             IDS[0],
                    status:         "uploaded",
                    stage:          null,
                    processedItems: 0,
                    totalItems:     null,
                    errorCode:      null,
                    errorEntryPath: null,
                    sizeBytes:      "PK zip bytes".length,
                    uploadedAt:     new Date(clock.now()).toISOString(),
                    finishedAt:     null,
                    summary:        null,
                },
            });
            assert.equal(store.rows.length, 1);
            assert.equal(store.rows[0].userId, TEACHER.uid);
            assert.deepEqual(listFiles(), [path.join(String(TEACHER.uid), `${IDS[0]}.zip`)]);
            assert.equal(fs.readFileSync(path.join(root, store.rows[0].filePath), "utf8"), "PK zip bytes");
        });

        it("refuses a request without a file with 400 PACKAGE_REQUIRED", async () => {
            const form = new FormData();
            form.append("note", "no file");

            assert.deepEqual(await post(form), {
                status: 400,
                body:   { error: "A package file is required.", code: "PACKAGE_REQUIRED" },
            });
            const json = await post(JSON.stringify({ package: "x" }), {
                headers: { "Content-Type": "application/json" },
            });
            assert.equal(json.status, 400);
            assert.equal(json.body.code, "PACKAGE_REQUIRED");
            assert.equal(store.rows.length, 0);
            assert.deepEqual(listFiles(), []);
        });

        it("refuses a file that is not a zip with 400 INVALID_FILE_TYPE", async () => {
            for (const options of [{ name: "takeout.pdf" }, { type: "application/pdf" }]) {
                const response = await post(packageForm("PK", options));
                assert.equal(response.status, 400);
                assert.equal(response.body.code, "INVALID_FILE_TYPE");
            }
            assert.equal(store.rows.length, 0);
            assert.deepEqual(listFiles(), []);
        });

        it("refuses a package over the limit with 413 PACKAGE_TOO_LARGE and the limit", async () => {
            const response = await post(packageForm("x".repeat(MAX_BYTES + 1)));

            assert.deepEqual(response, {
                status: 413,
                body:   {
                    error:    "The package is larger than allowed.",
                    code:     "PACKAGE_TOO_LARGE",
                    maxBytes: MAX_BYTES,
                },
            });
            assert.equal(store.rows.length, 0);
            assert.deepEqual(listFiles(), []);
        });

        it("refuses another file field or a second file with 400 UNEXPECTED_FILE_FIELD", async () => {
            const twoFiles = packageForm();
            twoFiles.append("package", new Blob(["PK"], { type: "application/zip" }), "second.zip");

            for (const form of [packageForm("PK", { field: "file" }), twoFiles]) {
                const response = await post(form);
                assert.equal(response.status, 400);
                assert.equal(response.body.code, "UNEXPECTED_FILE_FIELD");
            }
            assert.equal(store.rows.length, 0);
            assert.deepEqual(listFiles(), []);
        });

        it("refuses a malformed multipart body with 400 INVALID_UPLOAD", async () => {
            const response = await post("--broken\r\nnot a part", {
                headers: { "Content-Type": "multipart/form-data; boundary=broken" },
            });

            assert.equal(response.status, 400);
            assert.equal(response.body.code, "INVALID_UPLOAD");
            assert.equal(store.rows.length, 0);
            assert.deepEqual(listFiles(), []);
        });

        it("refuses a second upload while an import is in progress with 409, and deletes it", async () => {
            const first = await post();
            const second = await post(packageForm("other"));

            assert.equal(second.status, 409);
            assert.equal(second.body.code, "IMPORT_IN_PROGRESS");
            assert.deepEqual(second.body.import, first.body.import);
            assert.equal(store.rows.length, 1);
            assert.deepEqual(listFiles(), [path.join(String(TEACHER.uid), `${IDS[0]}.zip`)]);
        });

        it("refuses an impersonation with 403 before anything is written", async () => {
            session = IMPERSONATING_ADMIN;

            assert.deepEqual(await post(), {
                status: 403,
                body:   {
                    error: "A takeout package cannot be imported while impersonating a teacher.",
                    code:  "IMPERSONATION_NOT_ALLOWED",
                },
            });
            assert.deepEqual(generatedIds, []);
            assert.equal(store.rows.length, 0);
            assert.equal(fs.existsSync(path.join(root, "takeout-imports")), false);
        });

        it("refuses other roles and missing sessions before anything is written", async () => {
            for (const [refused, status, code] of [
                [STUDENT, 403, "FORBIDDEN"],
                [ADMIN, 403, "FORBIDDEN"],
                [null, 401, "NOT_AUTHENTICATED"],
            ]) {
                session = refused;
                const response = await post();
                assert.equal(response.status, status);
                assert.equal(response.body.code, code);
            }
            assert.deepEqual(generatedIds, []);
            assert.equal(store.rows.length, 0);
            assert.equal(fs.existsSync(path.join(root, "takeout-imports")), false);
        });

        it("records the import for the session's account only, whatever the client sends", async () => {
            store.insert({ id: IDS[2], userId: OTHER_TEACHER.uid, status: "processing" });
            const form = packageForm();
            form.append("userId", String(OTHER_TEACHER.uid));
            form.append("id", IDS[2]);

            const response = await post(form);

            assert.equal(response.status, 202);
            assert.equal(response.body.import.id, IDS[0]);
            const own = store.rows.find(row => row.id === IDS[0]);
            assert.equal(own.userId, TEACHER.uid);
            assert.equal(own.filePath, `takeout-imports/${TEACHER.uid}/${IDS[0]}.zip`);
            assert.equal(store.rows.find(row => row.id === IDS[2]).status, "processing");
        });

        it("answers 500 INTERNAL_ERROR and deletes the upload when the import cannot be recorded", async () => {
            await new Promise(resolve => server.close(resolve));
            await start({
                ...store,
                async createUploaded() {
                    throw new Error("database down");
                },
            });

            assert.deepEqual(await post(), {
                status: 500,
                body:   { error: "Internal server error", code: "INTERNAL_ERROR" },
            });
            assert.deepEqual(listFiles(), []);
        });
    });

    describe("GET /takeout/imports/latest", () => {
        it("answers null and the size limit when the teacher has no import", async () => {
            const response = await latest();

            assert.deepEqual(response.body, { import: null, maxBytes: MAX_BYTES });
            assert.equal(response.status, 200);
            assert.equal(response.cacheControl, "private, no-store");
        });

        it("shows an uploaded import as the upload answered it", async () => {
            const uploaded = await post();

            const response = await latest();

            assert.equal(response.status, 200);
            assert.deepEqual(response.body, { import: uploaded.body.import, maxBytes: MAX_BYTES });
            assert.deepEqual(Object.keys(response.body.import).sort(), VIEW_KEYS);
        });

        it("shows the stage and progress of an import being processed", async () => {
            await post();
            const [claimed] = await store.claimDue({ limit: 1, leaseMs: 60_000 });
            await store.recordProgress(claimed.id, { stage: "cases", processedItems: 2, totalItems: 5 }, 60_000);

            const { body } = await latest();

            assert.equal(body.import.status, "processing");
            assert.equal(body.import.stage, "cases");
            assert.equal(body.import.processedItems, 2);
            assert.equal(body.import.totalItems, 5);
            assert.equal(body.import.errorCode, null);
            assert.equal(body.import.summary, null);
        });

        it("shows a completed import with its summary and its counts per outcome", async () => {
            const summary = buildImportSummary({
                format: "ethicapp-takeout/v2",
                counts: { cases: 2, designs: 1, leftOutDesigns: 1, activities: 3 },
                cases:  [
                    caseSummaryEntry({ sourceUuid: IDS[1], uuid: IDS[1], title: "El puente", outcome: "imported" }),
                    caseSummaryEntry({
                        sourceUuid: IDS[2], uuid: null, title: "Otro", outcome: "failed", reasons: ["license-unknown"],
                    }),
                ],
                designs: [
                    designSummaryEntry({ sourceUuid: IDS[0], uuid: IDS[0], title: "Diseño", outcome: "already-present" }),
                    designSummaryEntry({ sourceUuid: IDS[2], uuid: null, title: "Fuera", outcome: "left-out" }),
                ],
            });
            await post();
            const [claimed] = await store.claimDue({ limit: 1, leaseMs: 60_000 });
            await store.recordProgress(claimed.id, { stage: "finishing", processedItems: 3, totalItems: 3 }, 60_000);
            clock.advance(5_000);
            await store.markDone(claimed.id, { summary });

            const { body } = await latest();

            assert.equal(body.import.status, "completed");
            assert.equal(body.import.processedItems, 3);
            assert.equal(body.import.finishedAt, new Date(clock.now()).toISOString());
            assert.deepEqual(body.import.summary, summary);
            assert.deepEqual(body.import.summary.outcomeCounts, {
                cases:      { "imported": 1, "imported-as-copy": 0, "already-present": 0, "failed": 1 },
                designs:    {
                    "imported": 0, "imported-as-copy": 0, "already-present": 1, "failed": 0, "left-out": 1,
                },
                activities: { "not-imported": 3 },
            });
        });

        it("shows a failed import with its code and entry path, and no summary", async () => {
            await post();
            const [claimed] = await store.claimDue({ limit: 1, leaseMs: 60_000 });
            await store.markFailed(claimed.id, "ENTRY_CHECKSUM_MISMATCH", {
                entryPath: "cases/0b5a1c9e/case.pdf",
                summary:   { partial: true },
            });

            const { body } = await latest();

            assert.equal(body.import.status, "failed");
            assert.equal(body.import.errorCode, "ENTRY_CHECKSUM_MISMATCH");
            assert.equal(body.import.errorEntryPath, "cases/0b5a1c9e/case.pdf");
            assert.equal(body.import.summary, null);
            assert.notEqual(body.import.finishedAt, null);
        });

        it("shows the most recent import", async () => {
            store.insert({ id: IDS[1], userId: TEACHER.uid, status: "failed", errorCode: "INVALID_ZIP" });
            clock.advance(1_000);
            store.insert({ id: IDS[2], userId: TEACHER.uid, status: "uploaded" });

            assert.equal((await latest()).body.import.id, IDS[2]);
        });

        it("never shows another account's import", async () => {
            store.insert({ id: IDS[1], userId: OTHER_TEACHER.uid, status: "processing", stage: "cases" });

            assert.deepEqual((await latest()).body, { import: null, maxBytes: MAX_BYTES });

            await post();
            assert.equal((await latest()).body.import.id, IDS[0]);
            session = OTHER_TEACHER;
            assert.equal((await latest()).body.import.id, IDS[1]);
        });

        it("lets an administrator impersonating the teacher read it, and refuses other roles", async () => {
            store.insert({ id: IDS[1], userId: TEACHER.uid });
            session = IMPERSONATING_ADMIN;
            assert.equal((await latest()).body.import.id, IDS[1]);

            for (const [refused, status, code] of [
                [STUDENT, 403, "FORBIDDEN"],
                [ADMIN, 403, "FORBIDDEN"],
                [null, 401, "NOT_AUTHENTICATED"],
            ]) {
                session = refused;
                const response = await latest();
                assert.equal(response.status, status);
                assert.equal(response.body.code, code);
            }
        });

        it("answers 500 INTERNAL_ERROR when the import cannot be read", async () => {
            await new Promise(resolve => server.close(resolve));
            await start({
                async findLatestForUser() {
                    throw new Error("database down");
                },
            });

            const response = await latest();
            assert.equal(response.status, 500);
            assert.equal(response.body.code, "INTERNAL_ERROR");
        });
    });
});

describe("takeoutImportView (#1465)", () => {
    it("keeps the package path, owner and lease on the server", () => {
        const view = takeoutImportView({
            id:             IDS[0],
            userId:         5,
            status:         "processing",
            attempts:       1,
            nextAttemptAt:  new Date(),
            filePath:       "takeout-imports/5/x.zip",
            sizeBytes:      10,
            stage:          "designs",
            processedItems: 4,
            totalItems:     6,
            errorCode:      null,
            errorEntryPath: null,
            summary:        { stale: true },
            uploadedAt:     "2026-12-25T12:00:00.000Z",
            finishedAt:     null,
        });

        assert.deepEqual(Object.keys(view).sort(), VIEW_KEYS);
        assert.equal(view.summary, null);
        assert.equal(view.uploadedAt, "2026-12-25T12:00:00.000Z");
        assert.equal(takeoutImportView(null), null);
    });
});
