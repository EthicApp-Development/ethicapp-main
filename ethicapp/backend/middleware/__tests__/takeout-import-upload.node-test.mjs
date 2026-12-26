// The upload of a takeout package for an import (#1461) on an in-memory
// Express app and a temporary uploads root: the zip goes straight to its
// protected path as a partial file, is renamed into place and recorded, a
// second upload while an import is in progress is refused and deleted, and
// the refusals (no session, wrong type, too large, extra files, no file)
// leave nothing behind.
/* global fetch, FormData */
import assert from "node:assert/strict";
import { Blob } from "node:buffer";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
    createTakeoutImportUpload,
    isZipFilePart,
    uploadErrorResponse,
} from "../takeout-import-upload.js";
import { createTakeoutImportUploads, IMPORT_IN_PROGRESS } from "../../services/takeout-import/import-uploads.js";
import { createInMemoryImportStore } from "../../services/takeout-import/__tests__/in-memory-import-store.mjs";
import { DEFAULT_MAX_PACKAGE_BYTES } from "../../services/takeout-import/import-package-size.js";

const silentLogger = { info() {}, warn() {}, error() {} };
const TEACHER = 5;
const IDS = [
    "0b5a1c9e-1111-4a2b-8c3d-000000000001",
    "0b5a1c9e-1111-4a2b-8c3d-000000000002",
    "0b5a1c9e-1111-4a2b-8c3d-000000000003",
];

async function withServer(app, callback) {
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
    });
    try {
        return await callback(`http://127.0.0.1:${server.address().port}`);
    } finally {
        await new Promise((resolve, reject) => {
            server.close(error => (error ? reject(error) : resolve()));
        });
    }
}

function packageForm(content = "PK zip bytes", { field = "package", name = "takeout.zip", type = "application/zip" } = {}) {
    const form = new FormData();
    form.append(field, new Blob([content], { type }), name);
    return form;
}

function listFiles(root) {
    const directory = path.join(root, "takeout-imports");
    if (!fs.existsSync(directory)) {
        return [];
    }
    return fs.readdirSync(directory, { recursive: true })
        .filter(entry => fs.statSync(path.join(directory, entry)).isFile())
        .sort();
}

describe("takeout import upload (#1461)", () => {
    let root;
    let store;
    let nextId;

    // The app a route would build: a session, the upload, then the record.
    function createApp({ uid = TEACHER, maxBytes = 64 } = {}) {
        const uploads = createTakeoutImportUploads({ store, uploadsRoot: root, logger: silentLogger });
        const app = express();
        app.use((req, res, next) => {
            req.session = uid === null ? {} : { uid, role: "P" };
            next();
        });
        app.post(
            "/takeout/imports",
            createTakeoutImportUpload({
                uploadsRoot: root,
                maxBytes,
                generateId:  () => IDS[nextId++],
                logger:      silentLogger,
            }),
            async (req, res) => {
                const result = await uploads.recordUploadedPackage({ userId: req.session.uid, file: req.file });
                if (!result.created) {
                    res.status(409).json({ code: IMPORT_IN_PROGRESS, importId: result.import.id });
                    return;
                }
                res.status(202).json({ import: result.import });
            }
        );
        return app;
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-import-upload-"));
        store = createInMemoryImportStore();
        nextId = 0;
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it("stores the package at its protected path and records the import", async () => {
        await withServer(createApp(), async (baseUrl) => {
            const response = await fetch(`${baseUrl}/takeout/imports`, { method: "POST", body: packageForm() });
            const body = await response.json();

            assert.equal(response.status, 202);
            assert.equal(body.import.id, IDS[0]);
            assert.equal(body.import.userId, TEACHER);
            assert.equal(body.import.status, "uploaded");
            assert.equal(body.import.filePath, `takeout-imports/${TEACHER}/${IDS[0]}.zip`);
            assert.equal(body.import.sizeBytes, "PK zip bytes".length);
        });

        assert.deepEqual(listFiles(root), [path.join(String(TEACHER), `${IDS[0]}.zip`)]);
        assert.equal(fs.readFileSync(path.join(root, store.rows[0].filePath), "utf8"), "PK zip bytes");
    });

    it("refuses a second upload while an import is in progress, and deletes it", async () => {
        await withServer(createApp(), async (baseUrl) => {
            await fetch(`${baseUrl}/takeout/imports`, { method: "POST", body: packageForm() });
            const response = await fetch(`${baseUrl}/takeout/imports`, { method: "POST", body: packageForm("other") });

            assert.equal(response.status, 409);
            assert.deepEqual(await response.json(), { code: "IMPORT_IN_PROGRESS", importId: IDS[0] });
        });

        assert.equal(store.rows.length, 1);
        assert.deepEqual(listFiles(root), [path.join(String(TEACHER), `${IDS[0]}.zip`)]);
    });

    it("accepts a new upload once the previous import has finished", async () => {
        await withServer(createApp(), async (baseUrl) => {
            await fetch(`${baseUrl}/takeout/imports`, { method: "POST", body: packageForm() });
            store.rows[0].status = "completed";
            const response = await fetch(`${baseUrl}/takeout/imports`, {
                method: "POST",
                body:   packageForm("again", { type: "application/x-zip-compressed", name: "TAKEOUT.ZIP" }),
            });

            assert.equal(response.status, 202);
        });

        assert.equal(store.rows.length, 2);
    });

    it("refuses a package over the limit with PACKAGE_TOO_LARGE and the limit, leaving no file", async () => {
        await withServer(createApp({ maxBytes: 8 }), async (baseUrl) => {
            const response = await fetch(`${baseUrl}/takeout/imports`, {
                method: "POST",
                body:   packageForm("more than eight bytes"),
            });

            assert.equal(response.status, 413);
            assert.deepEqual(await response.json(), {
                error: "The package is larger than allowed.", code: "PACKAGE_TOO_LARGE", maxBytes: 8,
            });
        });

        assert.deepEqual(listFiles(root), []);
        assert.equal(store.rows.length, 0);
    });

    it("refuses a file that is not a zip, a file in another field, two files and no file", async () => {
        await withServer(createApp(), async (baseUrl) => {
            const post = body => fetch(`${baseUrl}/takeout/imports`, { method: "POST", body });
            const twoFiles = packageForm();
            twoFiles.append("package", new Blob(["second"], { type: "application/zip" }), "second.zip");
            const noFile = new FormData();
            noFile.append("note", "hello");

            const cases = [
                [packageForm("pdf", { name: "case.pdf", type: "application/pdf" }), 400, "INVALID_FILE_TYPE"],
                [packageForm("zip", { name: "takeout.zip", type: "text/plain" }), 400, "INVALID_FILE_TYPE"],
                [packageForm("zip", { field: "file" }), 400, "UNEXPECTED_FILE_FIELD"],
                [twoFiles, 400, "UNEXPECTED_FILE_FIELD"],
                [noFile, 400, "PACKAGE_REQUIRED"],
            ];
            for (const [body, status, code] of cases) {
                const response = await post(body);
                assert.equal(response.status, status, code);
                assert.equal((await response.json()).code, code);
            }
        });

        assert.deepEqual(listFiles(root), []);
        assert.equal(store.rows.length, 0);
    });

    it("refuses a request without a session user", async () => {
        await withServer(createApp({ uid: null }), async (baseUrl) => {
            const response = await fetch(`${baseUrl}/takeout/imports`, { method: "POST", body: packageForm() });

            assert.equal(response.status, 401);
            assert.equal((await response.json()).code, "NOT_AUTHENTICATED");
        });

        assert.deepEqual(listFiles(root), []);
    });

    it("deletes the file when the import cannot be recorded", async () => {
        store.createUploaded = async () => {
            throw new Error("connection lost");
        };
        const app = createApp();
        app.use((error, req, res, next) => {
            void next;
            res.status(500).json({ code: "INTERNAL_ERROR" });
        });

        await withServer(app, async (baseUrl) => {
            const response = await fetch(`${baseUrl}/takeout/imports`, { method: "POST", body: packageForm() });
            assert.equal(response.status, 500);
        });

        assert.deepEqual(listFiles(root), []);
    });
});

describe("takeout import upload helpers (#1461)", () => {
    it("recognizes a zip by name and declared type", () => {
        assert.equal(isZipFilePart({ originalname: "a.zip", mimetype: "application/zip" }), true);
        assert.equal(isZipFilePart({ originalname: "a.ZIP", mimetype: "Application/Octet-Stream" }), true);
        assert.equal(isZipFilePart({ originalname: "a.zip.pdf", mimetype: "application/zip" }), false);
        assert.equal(isZipFilePart({ originalname: "a.zip", mimetype: "application/pdf" }), false);
        assert.equal(isZipFilePart({}), false);
    });

    it("maps errors to stable codes", () => {
        assert.deepEqual(uploadErrorResponse({ code: "LIMIT_FILE_SIZE" }, DEFAULT_MAX_PACKAGE_BYTES).body.maxBytes, 104857600);
        assert.equal(uploadErrorResponse(new Error("Unexpected end of form"), 1).body.code, "INVALID_UPLOAD");
        assert.equal(uploadErrorResponse(Object.assign(new Error("x"), { code: "EACCES", syscall: "mkdir" }), 1).status, 500);
    });

    it("refuses a file that the middleware did not write for this user", async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-import-intake-"));
        try {
            const stray = path.join(root, "stray.zip.partial");
            fs.writeFileSync(stray, "x");
            const uploads = createTakeoutImportUploads({
                store: createInMemoryImportStore(), uploadsRoot: root, logger: silentLogger,
            });

            await assert.rejects(
                uploads.recordUploadedPackage({
                    userId: TEACHER,
                    file:   { importId: IDS[0], importUserId: TEACHER, path: stray },
                }),
                TypeError
            );
            assert.equal(fs.existsSync(stray), false);
            await assert.rejects(
                uploads.recordUploadedPackage({ userId: 6, file: { importId: IDS[0], importUserId: TEACHER } }),
                TypeError
            );
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
