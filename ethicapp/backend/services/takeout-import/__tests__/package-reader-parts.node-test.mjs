// The parts of the takeout package reader (#1462): its limits, the path
// rules, the error type, and the entry reader's inflate-time limit.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
    PACKAGE_READ_ERROR_CODES as CODES,
    PackageReadError,
    reportableEntryPath,
} from "../package-errors.js";
import { classifyEntryPath, isSafeEntryPath } from "../package-layout.js";
import {
    DEFAULT_MAX_PACKAGE_BYTES,
    MAX_COMPRESSION_RATIO,
    MAX_ENTRY_BYTES,
    MAX_ENTRY_COUNT,
    MAX_JSON_ENTRY_BYTES,
    MIB,
    resolvePackageLimits,
} from "../package-limits.js";
import { readZipDirectory } from "../zip-directory.js";
import { INFLATE_SLICE_BYTES, readEntryChunks } from "../zip-entry-reader.js";
import { writeRawZip } from "./takeout-import-fixtures.mjs";

const UUID = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";

describe("package limits", () => {
    it("defaults to a 100 MiB package and derives the uncompressed limit from it", () => {
        const limits = resolvePackageLimits();
        assert.equal(DEFAULT_MAX_PACKAGE_BYTES, 100 * MIB);
        assert.deepEqual({ ...limits }, {
            maxPackageBytes:      100 * MIB,
            maxUncompressedBytes: 400 * MIB,
            maxEntryCount:        10_000,
            maxEntryBytes:        64 * MIB,
            maxJsonEntryBytes:    8 * MIB,
            maxCompressionRatio:  100,
            ratioCheckMinBytes:   64 * 1024,
        });
        assert.equal(MAX_ENTRY_COUNT, limits.maxEntryCount);
        assert.equal(MAX_ENTRY_BYTES, limits.maxEntryBytes);
        assert.equal(MAX_JSON_ENTRY_BYTES, limits.maxJsonEntryBytes);
        assert.equal(MAX_COMPRESSION_RATIO, limits.maxCompressionRatio);
    });

    it("follows the package size limit the upload passes", () => {
        const limits = resolvePackageLimits({ maxPackageBytes: 250 * MIB });
        assert.equal(limits.maxPackageBytes, 250 * MIB);
        assert.equal(limits.maxUncompressedBytes, 1000 * MIB);
    });

    it("refuses limits that are not integers", () => {
        assert.throws(() => resolvePackageLimits({ maxPackageBytes: 0 }), TypeError);
        assert.throws(() => resolvePackageLimits({ maxPackageBytes: "100" }), TypeError);
        assert.throws(() => resolvePackageLimits({ overrides: { maxEntryCount: 1.5 } }), TypeError);
    });
});

describe("package layout", () => {
    it("accepts the layout's paths and gives their kind and owner", () => {
        assert.deepEqual(classifyEntryPath(`cases/${UUID}/envelope.json`), { kind: "case_envelope", ownerUuid: UUID });
        assert.deepEqual(classifyEntryPath(`cases/${UUID}/source/case.pdf`), { kind: "case_pdf", ownerUuid: UUID });
        assert.deepEqual(classifyEntryPath(`cases/${UUID}/rendered/page-12.png`),
            { kind: "case_rendered_page", ownerUuid: UUID });
        assert.deepEqual(classifyEntryPath(`designs/${UUID}/design.json`), { kind: "design_document", ownerUuid: UUID });
        assert.deepEqual(classifyEntryPath("activities/3/activity.json"), { kind: "activity_document", ownerUuid: null });
        for (const outside of [
            "manifest.json",
            `cases/${UUID.toUpperCase()}/envelope.json`,
            `cases/${UUID}/rendered/page-0.png`,
            "activities/0/activity.json",
            `designs/${UUID}/design.json/extra`,
        ]) {
            assert.equal(classifyEntryPath(outside), null, outside);
        }
    });

    it("refuses unsafe names", () => {
        for (const name of ["", "/a", "a//b", "a/./b", "a/../b", "..", "a\\b", "C:/a", "a/", "a b", "a\u0000b", "é",
            "a".repeat(256)]) {
            assert.equal(isSafeEntryPath(name), false, JSON.stringify(name));
        }
        assert.equal(isSafeEntryPath(`cases/${UUID}/envelope.json`), true);
    });
});

describe("package read errors", () => {
    it("have unique upper-case codes, each with a message", () => {
        const codes = Object.values(CODES);
        assert.equal(new Set(codes).size, codes.length);
        for (const [key, code] of Object.entries(CODES)) {
            assert.equal(key, code);
            assert.match(code, /^[A-Z][A-Z0-9_]*$/u);
            assert.ok(new PackageReadError(code).message.length > 0);
        }
        assert.throws(() => new PackageReadError("SOMETHING_ELSE"), TypeError);
    });

    it("carry the entry path only when it is printable", () => {
        const error = new PackageReadError(CODES.INVALID_JSON, { entryPath: "designs/x/envelope.json" });
        assert.deepEqual(error.toRecord(), { code: "INVALID_JSON", entryPath: "designs/x/envelope.json" });
        assert.match(error.message, /designs\/x\/envelope\.json/u);
        assert.equal(reportableEntryPath("a\nb"), null);
        assert.equal(reportableEntryPath("a".repeat(256)), null);
        assert.equal(new PackageReadError(CODES.INVALID_ENTRY_PATH, { entryPath: "\u0007" }).entryPath, null);
    });
});

describe("zip entry reader", () => {
    let root;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-takeout-zip-"));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    async function openEntry(entries, name, overrides = {}) {
        const filePath = writeRawZip(path.join(root, "entries.zip"), entries);
        const handle = await fs.promises.open(filePath, "r");
        const { size } = await handle.stat();
        const directory = await readZipDirectory(handle, size, resolvePackageLimits({ overrides }));
        return { handle, entry: directory.find(item => item.path === name) };
    }

    it("stops a lying entry while inflating, before it yields more than it declared", async () => {
        const declared = 1000;
        const { handle, entry } = await openEntry([
            { name: "bomb.json", data: Buffer.alloc(32 * MIB, 0x20), declaredSize: declared },
        ], "bomb.json");
        let yielded = 0;
        try {
            await assert.rejects((async () => {
                for await (const chunk of readEntryChunks(handle, entry)) {
                    yielded += chunk.length;
                }
            })(), { code: CODES.INFLATED_SIZE_MISMATCH, entryPath: "bomb.json" });
        } finally {
            await handle.close();
        }
        assert.ok(yielded <= declared, `${yielded} bytes yielded`);
    });

    it("inflates a deflated entry in slices, whatever its size", async () => {
        const data = Buffer.alloc(32 * MIB, 0x61);
        const { handle, entry } = await openEntry([{ name: "a.json", data }], "a.json",
            { maxCompressionRatio: 10_000 });
        const sizes = [];
        try {
            for await (const chunk of readEntryChunks(handle, entry, { byteCount: data.length })) {
                sizes.push(chunk.length);
            }
        } finally {
            await handle.close();
        }
        assert.equal(sizes.reduce((sum, size) => sum + size, 0), data.length);
        // Deflate expands at most about 1,032 times.
        assert.ok(sizes.length > 1);
        assert.ok(Math.max(...sizes) <= INFLATE_SLICE_BYTES * 1100, `largest chunk ${Math.max(...sizes)}`);
    });

    it("refuses entries that overlap in the file", async () => {
        const filePath = writeRawZip(path.join(root, "overlap.zip"), [
            { name: "a.json", data: Buffer.from("{}"), method: 0 },
            { name: "b.json", data: Buffer.from("{}"), method: 0 },
        ]);
        const bytes = fs.readFileSync(filePath);
        // Point b.json's central record at a.json's local header.
        const second = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
        bytes.writeUInt32LE(0, second + 42);
        fs.writeFileSync(filePath, bytes);
        const handle = await fs.promises.open(filePath, "r");
        try {
            await assert.rejects(readZipDirectory(handle, bytes.length, resolvePackageLimits()),
                { code: CODES.INVALID_ZIP });
        } finally {
            await handle.close();
        }
    });
});
