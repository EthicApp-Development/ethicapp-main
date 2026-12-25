import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { validateRepresentation } from "../../services/takeout/content-schemas.js";
import { buildCaseDocumentManifest, digestFile } from "../pdf-render-manifest.js";

async function withTemporaryFile(content, run) {
    const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "pdf-render-manifest-"));
    try {
        const filePath = path.join(directory, "case.pdf");
        await fs.promises.writeFile(filePath, content);
        await run(filePath);
    } finally {
        await fs.promises.rm(directory, { recursive: true, force: true });
    }
}

function sha256(content) {
    return crypto.createHash("sha256").update(content).digest("hex");
}

const CASE_ROW = {
    case_uuid:        "0b6f3c2e-6f1d-4a57-9d3e-2f8a4c1b7e90",
    title:            "Caso de prueba",
    author_firstname: "Tom",
    author_lastname:  "Teacher",
    author_email:     "anon-author-12@anonymous.invalid",
    created_at:       new Date("2026-05-18T12:00:00.000Z"),
    updated_at:       new Date("2026-12-20T08:30:00.000Z"),
};

const IMAGE = {
    sequenceNumber: 1,
    pageNumber:     1,
    contentType:    "image/png",
    width:          1240,
    height:         1754,
    url:            "/uploads/cases/12/rendered/page-1.png",
    packagePath:    "rendered/page-1.png",
    storagePath:    "/uploads/cases/12/rendered/page-1.png",
    sha256:         "c".repeat(64),
    byteCount:      2048,
};

// A job the console queued again after erasing the author's email: its row
// never had the source columns filled (#1317).
function jobWithoutSourceDigest() {
    return {
        id:                9,
        owner_type:        "case",
        owner_id:          12,
        source_path:       "/uploads/cases/12/case.pdf",
        source_sha256:     null,
        source_byte_count: null,
        metadata:          { reason: "author_email_erased" },
    };
}

function manifestFor(job, source, caseObj = CASE_ROW) {
    return buildCaseDocumentManifest({
        caseObj,
        job,
        source,
        pageCount:   1,
        textContent: "Texto del caso.\n",
        images:      [IMAGE],
        dpi:         150,
        now:         new Date("2026-12-24T10:00:00.000Z"),
    });
}

test("digestFile streams a file into its SHA-256 and byte count", async () => {
    // Several stream chunks (64 KiB each), and a length that is not a multiple of one.
    const content = crypto.randomBytes(3 * 64 * 1024 + 123);
    await withTemporaryFile(content, async (filePath) => {
        assert.deepEqual(await digestFile(filePath), { sha256: sha256(content), byteCount: content.length });
    });
    await withTemporaryFile(Buffer.alloc(0), async (filePath) => {
        assert.deepEqual(await digestFile(filePath), { sha256: sha256(Buffer.alloc(0)), byteCount: 0 });
    });
});

test("digestFile rejects for a file that does not exist", async () => {
    await assert.rejects(digestFile(path.join(os.tmpdir(), `missing-${crypto.randomUUID()}.pdf`)), { code: "ENOENT" });
});

test("a job row without a source hash gets a manifest with the rendered PDF's digest, valid against case-document-representation-v1", async () => {
    const content = Buffer.from("%PDF-1.7\n% a case document\n%%EOF\n");
    await withTemporaryFile(content, async (filePath) => {
        const source = await digestFile(filePath);
        const manifest = manifestFor(jobWithoutSourceDigest(), source);

        assert.equal(manifest.metadata.source.sha256, sha256(content));
        assert.equal(manifest.metadata.source.byteCount, content.length);
        assert.equal(manifest.metadata.source.storagePath, "/uploads/cases/12/case.pdf");
        assert.deepEqual(validateRepresentation(manifest), { valid: true, errors: [] });
    });
});

test("the manifest the worker wrote before #1317, with the row's null hash, does not validate", () => {
    const manifest = manifestFor(jobWithoutSourceDigest(), { sha256: "a".repeat(64), byteCount: 10 });
    manifest.metadata.source.sha256 = null;

    const { valid, errors } = validateRepresentation(manifest);
    assert.equal(valid, false);
    assert.ok(errors.some(error => error.instanceLocation === "#/metadata/source/sha256"));
});

test("a stale hash on the job row is not copied into the manifest", () => {
    const job = { ...jobWithoutSourceDigest(), source_sha256: "b".repeat(64), source_byte_count: "99" };
    const manifest = manifestFor(job, { sha256: "a".repeat(64), byteCount: 10 });

    assert.equal(manifest.metadata.source.sha256, "a".repeat(64));
    assert.equal(manifest.metadata.source.byteCount, 10);
    assert.deepEqual(validateRepresentation(manifest), { valid: true, errors: [] });
});

test("the manifest keeps the worker's timestamps, text digest and resolution", () => {
    const manifest = manifestFor(jobWithoutSourceDigest(), { sha256: "a".repeat(64), byteCount: 10 });

    assert.equal(manifest.metadata.createdAt, "2026-05-18T12:00:00.000Z");
    assert.equal(manifest.metadata.updatedAt, "2026-12-20T08:30:00.000Z");
    assert.equal(manifest.metadata.imageRepresentation.generatedAt, "2026-12-24T10:00:00.000Z");
    assert.deepEqual(manifest.metadata.imageRepresentation.resolution, { dpi: 150, unit: "dpi" });
    assert.equal(manifest.content.text.extractedAt, "2026-12-24T10:00:00.000Z");
    assert.equal(manifest.content.text.sha256, sha256("Texto del caso.\n"));
    assert.deepEqual(manifest.content.images, [IMAGE]);
});

test("the manifest names the case's author", () => {
    const manifest = manifestFor(jobWithoutSourceDigest(), { sha256: "a".repeat(64), byteCount: 10 });

    assert.deepEqual(manifest.metadata.author, {
        firstname: "Tom",
        lastname:  "Teacher",
        email:     "anon-author-12@anonymous.invalid",
    });
});

test("an author name or email the case lacks is left out of the manifest, which stays valid (#1455)", () => {
    const fields = { author_firstname: "firstname", author_lastname: "lastname", author_email: "email" };
    const cases = [
        ...Object.keys(fields).map(column => ({ [column]: null })),
        ...Object.keys(fields).map(column => ({ [column]: "  " })),
        { author_firstname: null, author_lastname: null, author_email: null },
        { author_firstname: undefined, author_lastname: "", author_email: null },
    ];

    for (const missing of cases) {
        const label = JSON.stringify(missing);
        const manifest = manifestFor(jobWithoutSourceDigest(), { sha256: "a".repeat(64), byteCount: 10 },
            { ...CASE_ROW, ...missing });
        const expected = Object.fromEntries(Object.entries(fields)
            .filter(([column]) => !Object.hasOwn(missing, column))
            .map(([column, key]) => [key, CASE_ROW[column]]));

        assert.deepEqual(manifest.metadata.author, expected, label);
        assert.deepEqual(validateRepresentation(manifest), { valid: true, errors: [] }, label);
    }
});

test("the author's names and email are written trimmed", () => {
    const manifest = manifestFor(jobWithoutSourceDigest(), { sha256: "a".repeat(64), byteCount: 10 }, {
        ...CASE_ROW,
        author_firstname: " Tom ",
        author_lastname:  "Teacher\n",
        author_email:     " tom@example.org",
    });

    assert.deepEqual(manifest.metadata.author,
        { firstname: "Tom", lastname: "Teacher", email: "tom@example.org" });
});
