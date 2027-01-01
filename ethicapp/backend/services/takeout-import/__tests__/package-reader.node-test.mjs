// The takeout package reader (#1462, epic #1460): packages written by the
// export (v2) and in the v1 format read and validate; crafted zips fail, each
// with its own code; PDFs stream out of the zip in bounded chunks and are
// checked again as they do.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
    completeDesignV2,
    leftoverDesignV1,
    malformedDesignV2,
} from "../../takeout/__tests__/takeout-design-fixtures.mjs";
import { PACKAGE_READ_ERROR_CODES as CODES, PackageReadError } from "../package-errors.js";
import { readTakeoutPackage } from "../package-reader.js";
import { READ_CHUNK_BYTES } from "../zip-entry-reader.js";
import {
    CASE_UUID,
    DESIGN_UUID,
    LEFT_OUT_DESIGN_UUID,
    REFERENCED_DESIGN_UUID,
    example,
    relist,
    repackPackage,
    serialize,
    sha256Of,
    writeRawZip,
    writeV1Package,
    writeV2Package,
} from "./takeout-import-fixtures.mjs";

const CASE_ENVELOPE = `cases/${CASE_UUID}/envelope.json`;
const CASE_PDF = `cases/${CASE_UUID}/source/case.pdf`;
const PAGE_2 = `cases/${CASE_UUID}/rendered/page-2.png`;
const DESIGN_ENVELOPE = `designs/${DESIGN_UUID}/envelope.json`;
const DESIGN_DOCUMENT = `designs/${DESIGN_UUID}/design.json`;
const ACTIVITY = "activities/1/activity.json";
const SECRET = "text-the-teacher-wrote-that-must-not-be-echoed";

async function collect(stream) {
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(chunk);
    }
    return chunks;
}

/** Asserts that reading `filePath` fails with `code` and, if given, `entryPath`. */
async function assertFails(filePath, code, { entryPath, ...options } = {}) {
    await assert.rejects(readTakeoutPackage(filePath, options), (error) => {
        assert.ok(error instanceof PackageReadError, `a PackageReadError, got ${error?.stack}`);
        assert.equal(error.code, code);
        if (entryPath !== undefined) {
            assert.equal(error.entryPath, entryPath);
        }
        return true;
    });
}

describe("takeout package reader (#1462)", () => {
    let root;
    let v2Path;

    beforeEach(async () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "ethicapp-takeout-import-"));
        v2Path = await writeV2Package(root);
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    // Repacks the export's v2 package after `change`, into a new file.
    let repacks = 0;
    function repack(change) {
        repacks += 1;
        return repackPackage(v2Path, path.join(root, `repacked-${repacks}.zip`), change);
    }

    describe("valid packages", () => {
        it("reads a package written by the current export (v2)", async () => {
            const read = await readTakeoutPackage(v2Path);

            assert.equal(read.format, "ethicapp-takeout/v2");
            assert.equal(read.manifest.schemaVersion, "takeout-manifest/v2");
            assert.deepEqual(read.counts, { cases: 1, designs: 1, leftOutDesigns: 1, activities: 1 });

            assert.equal(read.cases.length, 1);
            assert.equal(read.cases[0].caseUuid, CASE_UUID);
            assert.equal(read.cases[0].envelopePath, CASE_ENVELOPE);
            assert.equal(read.cases[0].pdfPath, CASE_PDF);
            assert.equal(read.cases[0].envelope.title, example("takeout-case-envelope-v1/own-case.json").title);

            const [design] = read.designs;
            assert.equal(design.designUuid, DESIGN_UUID);
            assert.equal(design.envelopePath, DESIGN_ENVELOPE);
            assert.equal(design.documentPath, DESIGN_DOCUMENT);
            assert.equal(design.documentFormat, "ethicapp-design/v2");
            assert.deepEqual(design.document, completeDesignV2());
            assert.equal(design.envelope.case.caseUuid, CASE_UUID);
            assert.equal(design.manifestResult.exported, true);
            assert.deepEqual(design.validation, { shapeErrors: [], completenessErrors: [] });

            assert.deepEqual(read.leftOutDesigns.map(item => [item.designUuid, item.title]),
                [[LEFT_OUT_DESIGN_UUID, "Old design"]]);
        });

        it("reads a package in the v1 format, whose design documents are only parsed", async () => {
            const read = await readTakeoutPackage(await writeV1Package(root));

            assert.equal(read.format, "ethicapp-takeout/v1");
            assert.deepEqual(read.counts, { cases: 1, designs: 2, leftOutDesigns: 0, activities: 1 });
            assert.equal(read.cases[0].pdfPath, CASE_PDF);
            assert.deepEqual(read.designs.map(design => design.designUuid), [DESIGN_UUID, REFERENCED_DESIGN_UUID]);
            for (const design of read.designs) {
                assert.equal(design.documentFormat, "ethicapp-v1");
                assert.equal(design.validation, null);
                assert.equal(design.envelope.schemaVersion, "takeout-design-envelope/v1");
                assert.equal(design.manifestResult.schema, "ethicapp-v1.schema.json");
            }
            assert.deepEqual(read.designs[0].document, leftoverDesignV1());
            assert.equal(read.designs[1].envelope.case.included, false);
            assert.deepEqual(read.leftOutDesigns, []);
        });

        it("reports a v2 design the target's registry refuses, without failing the package", async () => {
            const document = completeDesignV2();
            document.phases[0].items[0].type = "future-item";
            document.phases[0].items[0].definitionSchema = "future-item/v1";
            const read = await readTakeoutPackage(await writeV2Package(root, { designDocument: document }));

            assert.deepEqual(read.designs[0].validation.shapeErrors,
                [{ code: "unknown-type", path: "/phases/0/items/0/type" }]);
        });

        it("takes the package size limit as a parameter", async () => {
            const { size } = fs.statSync(v2Path);
            await readTakeoutPackage(v2Path, { maxPackageBytes: size });
            await assertFails(v2Path, CODES.PACKAGE_TOO_LARGE, { maxPackageBytes: size - 1 });
        });
    });

    describe("PDF streaming", () => {
        it("streams a case's PDF in bounded chunks, as stored", async () => {
            const pdfPath = await writeV2Package(root, { pdfSize: 1024 * 1024 });
            const read = await readTakeoutPackage(pdfPath);
            const source = fs.readFileSync(path.join(root, "source", CASE_UUID, "case.pdf"));

            const chunks = await collect(read.openEntryStream(read.cases[0].pdfPath));

            assert.ok(chunks.length >= 16, `${chunks.length} chunks`);
            assert.ok(chunks.every(chunk => chunk.length <= READ_CHUNK_BYTES));
            assert.ok(Buffer.concat(chunks).equals(source));
        });

        it("checks the PDF again as it streams, in case the file changed", async () => {
            const read = await readTakeoutPackage(v2Path);
            const bytes = fs.readFileSync(v2Path);
            const start = bytes.indexOf(Buffer.from("%PDF-1.7\n"));
            bytes[start + 20] ^= 0xff;
            fs.writeFileSync(v2Path, bytes);

            await assert.rejects(collect(read.openEntryStream(CASE_PDF)), { code: CODES.CORRUPT_ENTRY, entryPath: CASE_PDF });
        });

        it("refuses to stream an entry the package does not list", async () => {
            const read = await readTakeoutPackage(v2Path);
            assert.throws(() => read.openEntryStream("cases/../manifest.json"), { code: CODES.ENTRY_MISSING_FROM_PACKAGE });
        });
    });

    describe("crafted packages, each failing with its own code", () => {
        // The failures the issue lists. Each `prepare` returns the package
        // path and the reader options.
        const issueFailures = [
            {
                label:   "an oversized entry",
                code:    CODES.ENTRY_TOO_LARGE,
                prepare: async () => ({
                    filePath: await writeV2Package(root, { pdfSize: 512 * 1024 }),
                    options:  { entryPath: CASE_PDF, limits: { maxEntryBytes: 256 * 1024 } },
                }),
            },
            {
                label:   "too many entries",
                code:    CODES.TOO_MANY_ENTRIES,
                prepare: async () => ({ filePath: v2Path, options: { limits: { maxEntryCount: 5 } } }),
            },
            {
                label:   "a high compression ratio",
                code:    CODES.COMPRESSION_RATIO_TOO_HIGH,
                prepare: async () => ({
                    filePath: repack(({ files, manifest }) => {
                        const bomb = Buffer.from(`{"padding":"${" ".repeat(1024 * 1024)}"}`);
                        files.set(ACTIVITY, bomb);
                        relist(manifest, ACTIVITY, bomb);
                    }),
                    options: { entryPath: ACTIVITY },
                }),
            },
            {
                label:   "path traversal",
                code:    CODES.INVALID_ENTRY_PATH,
                prepare: async () => ({
                    filePath: repack(() => [{ name: "cases/../../etc/passwd", data: Buffer.from("root") }]),
                    options:  { entryPath: "cases/../../etc/passwd" },
                }),
            },
            {
                label:   "an entry missing from the manifest",
                code:    CODES.ENTRY_NOT_IN_MANIFEST,
                prepare: async () => ({
                    filePath: repack(({ manifest }) => {
                        manifest.entries = manifest.entries.filter(entry => entry.path !== PAGE_2);
                    }),
                    options: { entryPath: PAGE_2 },
                }),
            },
            {
                label:   "a manifest entry missing from the zip",
                code:    CODES.ENTRY_MISSING_FROM_PACKAGE,
                prepare: async () => ({
                    filePath: repack(({ files }) => {
                        files.delete(PAGE_2);
                    }),
                    options: { entryPath: PAGE_2 },
                }),
            },
            {
                label:   "a wrong sha256",
                code:    CODES.ENTRY_CHECKSUM_MISMATCH,
                prepare: async () => ({
                    filePath: repack(({ files }) => {
                        const pdf = Buffer.from(files.get(CASE_PDF));
                        pdf[pdf.length - 1] ^= 0xff;
                        files.set(CASE_PDF, pdf);
                    }),
                    options: { entryPath: CASE_PDF },
                }),
            },
            {
                label:   "an unknown format",
                code:    CODES.UNSUPPORTED_FORMAT,
                prepare: async () => ({
                    filePath: repack(({ manifest }) => {
                        manifest.format = "ethicapp-takeout/v3";
                    }),
                    options: {},
                }),
            },
            {
                label:   "an invalid envelope",
                code:    CODES.INVALID_CASE_ENVELOPE,
                prepare: async () => ({
                    filePath: repack(({ files, manifest }) => {
                        const envelope = JSON.parse(Buffer.from(files.get(CASE_ENVELOPE)).toString());
                        envelope.unknownField = SECRET;
                        const bytes = serialize(envelope);
                        files.set(CASE_ENVELOPE, bytes);
                        relist(manifest, CASE_ENVELOPE, bytes);
                    }),
                    options: { entryPath: CASE_ENVELOPE },
                }),
            },
            {
                // Declares 1,000 bytes and inflates to 8 MiB: stopped by the
                // inflate-time check, not by the declared sizes, which pass.
                label:   "a zip that lies about an entry's size",
                code:    CODES.INFLATED_SIZE_MISMATCH,
                prepare: async () => ({
                    filePath: repack(({ files, manifest }) => {
                        files.delete(ACTIVITY);
                        const record = manifest.entries.find(entry => entry.path === ACTIVITY);
                        record.byteCount = 1000;
                        delete record.sha256;
                        return [{ name: ACTIVITY, data: Buffer.alloc(8 * 1024 * 1024, 0x20), declaredSize: 1000 }];
                    }),
                    options: { entryPath: ACTIVITY, limits: { maxEntryBytes: 64 * 1024 } },
                }),
            },
        ];

        for (const { label, code, prepare } of issueFailures) {
            it(`${label}: ${code}`, async () => {
                const { filePath, options } = await prepare();
                await assertFails(filePath, code, options);
            });
        }

        it("gives each of them a code of its own", () => {
            const codes = issueFailures.map(failure => failure.code);
            assert.equal(new Set(codes).size, codes.length);
        });

        it("does not echo the envelope's text in the error", async () => {
            const { filePath } = await issueFailures.find(failure => failure.code === CODES.INVALID_CASE_ENVELOPE)
                .prepare();
            await assert.rejects(readTakeoutPackage(filePath), (error) => {
                assert.deepEqual(error.toRecord(), { code: CODES.INVALID_CASE_ENVELOPE, entryPath: CASE_ENVELOPE });
                assert.ok(error.details.length > 0);
                assert.equal(JSON.stringify({ message: error.message, details: error.details }).includes(SECRET), false);
                return true;
            });
        });
    });

    describe("other refusals", () => {
        it("a file that is missing, or not a zip", async () => {
            await assertFails(path.join(root, "missing.zip"), CODES.PACKAGE_NOT_READABLE);
            const notZip = path.join(root, "not-a-zip.zip");
            fs.writeFileSync(notZip, `%PDF-1.7 ${SECRET}`);
            await assertFails(notZip, CODES.INVALID_ZIP);
        });

        it("a truncated zip", async () => {
            const bytes = fs.readFileSync(v2Path);
            const truncated = path.join(root, "truncated.zip");
            fs.writeFileSync(truncated, bytes.subarray(0, bytes.length - 10));
            await assertFails(truncated, CODES.INVALID_ZIP);
        });

        it("an unsupported compression method, or an encrypted entry", async () => {
            const method = writeRawZip(path.join(root, "method.zip"), [
                { name: "manifest.json", data: Buffer.from("{}"), method: 0 },
            ]);
            const bytes = fs.readFileSync(method);
            const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
            const bzip2 = Buffer.from(bytes);
            bzip2.writeUInt16LE(12, central + 10);
            fs.writeFileSync(path.join(root, "bzip2.zip"), bzip2);
            await assertFails(path.join(root, "bzip2.zip"), CODES.INVALID_ZIP);

            const encrypted = Buffer.from(bytes);
            encrypted.writeUInt16LE(0x0801, central + 8);
            fs.writeFileSync(path.join(root, "encrypted.zip"), encrypted);
            await assertFails(path.join(root, "encrypted.zip"), CODES.INVALID_ZIP);
        });

        it("too many uncompressed bytes in all", async () => {
            const filePath = await writeV2Package(root, { pdfSize: 64 * 1024 });
            await assertFails(filePath, CODES.UNCOMPRESSED_SIZE_TOO_LARGE, { limits: { maxUncompressedBytes: 32 * 1024 } });
        });

        it("a JSON entry larger than the JSON entry limit", async () => {
            await assertFails(v2Path, CODES.ENTRY_TOO_LARGE, { limits: { maxJsonEntryBytes: 1024 } });
        });

        it("unsafe or unknown entry paths", async () => {
            const names = [
                "/etc/passwd",
                "cases\\evil.json",
                "C:/evil.json",
                `cases/${CASE_UUID}/`,
                "./manifest.json",
                "notes.txt",
                `cases/${CASE_UUID}/source/other.pdf`,
            ];
            for (const name of names) {
                const filePath = repack(() => [{ name, data: Buffer.from("x") }]);
                await assertFails(filePath, CODES.INVALID_ENTRY_PATH, { entryPath: name });
            }
            const notUtf8 = repack(() => [{ name: Buffer.from([0x63, 0xff, 0xfe]), data: Buffer.from("x") }]);
            await assertFails(notUtf8, CODES.INVALID_ENTRY_PATH, { entryPath: null });
        });

        it("duplicate paths, in the zip or in the manifest", async () => {
            const inZip = repack(({ files }) => [{ name: PAGE_2, data: files.get(PAGE_2), method: 0 }]);
            await assertFails(inZip, CODES.DUPLICATE_ENTRY, { entryPath: PAGE_2 });

            const inManifest = repack(({ manifest }) => {
                const { byteCount, sha256, ...record } = manifest.entries.find(entry => entry.path === PAGE_2);
                assert.ok(byteCount && sha256);
                manifest.entries.push(record);
            });
            await assertFails(inManifest, CODES.DUPLICATE_ENTRY, { entryPath: PAGE_2 });
        });

        it("no manifest, or one that is not JSON or does not validate", async () => {
            const noManifest = writeRawZip(path.join(root, "no-manifest.zip"), [
                { name: CASE_ENVELOPE, data: Buffer.from("{}") },
            ]);
            await assertFails(noManifest, CODES.MANIFEST_MISSING);

            const notJson = writeRawZip(path.join(root, "manifest-not-json.zip"), [
                { name: "manifest.json", data: Buffer.from(`{"format": "${SECRET}`) },
            ]);
            await assertFails(notJson, CODES.INVALID_MANIFEST, { entryPath: "manifest.json" });

            const extraField = repack(({ manifest }) => {
                manifest.importedBy = "someone";
            });
            await assertFails(extraField, CODES.INVALID_MANIFEST, { entryPath: "manifest.json" });

            const noFormat = repack(({ manifest }) => {
                delete manifest.format;
            });
            await assertFails(noFormat, CODES.UNSUPPORTED_FORMAT);
        });

        it("a v1 manifest that claims the v2 format", async () => {
            const v1Path = await writeV1Package(root);
            const filePath = repackPackage(v1Path, path.join(root, "v1-as-v2.zip"), ({ manifest }) => {
                manifest.format = "ethicapp-takeout/v2";
            });
            await assertFails(filePath, CODES.INVALID_MANIFEST);
        });

        it("a byteCount that is not the entry's size", async () => {
            const filePath = repack(({ manifest }) => {
                manifest.entries.find(entry => entry.path === PAGE_2).byteCount += 1;
            });
            await assertFails(filePath, CODES.ENTRY_SIZE_MISMATCH, { entryPath: PAGE_2 });
        });

        it("a zip that declares more bytes than an entry has", async () => {
            const filePath = repack(({ files, manifest }) => {
                const data = files.get(ACTIVITY);
                files.delete(ACTIVITY);
                manifest.entries.find(entry => entry.path === ACTIVITY).byteCount = data.length + 10;
                return [{ name: ACTIVITY, data, declaredSize: data.length + 10 }];
            });
            await assertFails(filePath, CODES.INFLATED_SIZE_MISMATCH, { entryPath: ACTIVITY });
        });

        it("a damaged entry: a wrong CRC-32, or deflated data that does not inflate", async () => {
            const wrongCrc = repack(({ files }) => {
                const data = files.get(PAGE_2);
                files.delete(PAGE_2);
                return [{ name: PAGE_2, data, method: 0, crc: 12345 }];
            });
            await assertFails(wrongCrc, CODES.CORRUPT_ENTRY, { entryPath: PAGE_2 });

            // 0xff starts a deflate block of the reserved type.
            const garbage = repack(({ files }) => {
                const data = files.get(ACTIVITY);
                files.delete(ACTIVITY);
                return [{ name: ACTIVITY, data, compressedData: Buffer.alloc(100, 0xff) }];
            });
            await assertFails(garbage, CODES.CORRUPT_ENTRY, { entryPath: ACTIVITY });
        });

        it("a JSON entry the import reads that is not JSON", async () => {
            const filePath = repack(({ files, manifest }) => {
                const bytes = Buffer.from(`not json: ${SECRET}`);
                files.set(DESIGN_ENVELOPE, bytes);
                relist(manifest, DESIGN_ENVELOPE, bytes);
            });
            await assert.rejects(readTakeoutPackage(filePath), (error) => {
                assert.equal(error.code, CODES.INVALID_JSON);
                assert.deepEqual(error.toRecord(), { code: CODES.INVALID_JSON, entryPath: DESIGN_ENVELOPE });
                assert.equal(error.cause, undefined);
                assert.equal(JSON.stringify({ message: error.message, details: error.details }).includes(SECRET), false);
                return true;
            });
        });

        it("an activity document that is not JSON is not read, only checked", async () => {
            const filePath = repack(({ files, manifest }) => {
                const bytes = Buffer.from("not json");
                files.set(ACTIVITY, bytes);
                relist(manifest, ACTIVITY, bytes);
            });
            const read = await readTakeoutPackage(filePath);
            assert.equal(read.counts.activities, 1);
        });

        it("an invalid design envelope, in either format", async () => {
            const withoutTitle = repack(({ files, manifest }) => {
                const envelope = JSON.parse(Buffer.from(files.get(DESIGN_ENVELOPE)).toString());
                delete envelope.title;
                const bytes = serialize(envelope);
                files.set(DESIGN_ENVELOPE, bytes);
                relist(manifest, DESIGN_ENVELOPE, bytes);
            });
            await assertFails(withoutTitle, CODES.INVALID_DESIGN_ENVELOPE, { entryPath: DESIGN_ENVELOPE });

            const v1Envelope = repack(({ files, manifest }) => {
                const bytes = serialize(example("takeout-design-envelope-v1/design-with-own-case.json"));
                files.set(DESIGN_ENVELOPE, bytes);
                relist(manifest, DESIGN_ENVELOPE, bytes);
            });
            await assertFails(v1Envelope, CODES.INVALID_DESIGN_ENVELOPE, { entryPath: DESIGN_ENVELOPE });
        });

        it("a v2 design document that fails the design v2 schema", async () => {
            const filePath = repack(({ files, manifest }) => {
                const bytes = serialize(malformedDesignV2());
                files.set(DESIGN_DOCUMENT, bytes);
                relist(manifest, DESIGN_DOCUMENT, bytes);
            });
            await assertFails(filePath, CODES.INVALID_DESIGN_DOCUMENT, { entryPath: DESIGN_DOCUMENT });
        });

        it("documents that disagree with each other or with the zip", async () => {
            const otherCase = "0b7e3c9a-2d4f-4e1a-b5c6-7d8e9f0a1b2c";
            const wrongUuid = repack(({ files, manifest }) => {
                const envelope = JSON.parse(Buffer.from(files.get(CASE_ENVELOPE)).toString());
                envelope.caseUuid = otherCase;
                const bytes = serialize(envelope);
                files.set(CASE_ENVELOPE, bytes);
                relist(manifest, CASE_ENVELOPE, bytes);
            });
            await assertFails(wrongUuid, CODES.INCONSISTENT_PACKAGE, { entryPath: CASE_ENVELOPE });

            const pdfWithoutEnvelope = repack(({ files, manifest }) => {
                files.delete(CASE_ENVELOPE);
                manifest.entries = manifest.entries.filter(entry => entry.path !== CASE_ENVELOPE);
                const envelope = JSON.parse(Buffer.from(files.get(DESIGN_ENVELOPE)).toString());
                envelope.case = null;
                const bytes = serialize(envelope);
                files.set(DESIGN_ENVELOPE, bytes);
                relist(manifest, DESIGN_ENVELOPE, bytes);
            });
            await assertFails(pdfWithoutEnvelope, CODES.INCONSISTENT_PACKAGE, { entryPath: CASE_PDF });

            const caseNotInPackage = repack(({ files, manifest }) => {
                const envelope = JSON.parse(Buffer.from(files.get(DESIGN_ENVELOPE)).toString());
                envelope.case = { caseUuid: otherCase, included: true, envelope: `cases/${otherCase}/envelope.json` };
                const bytes = serialize(envelope);
                files.set(DESIGN_ENVELOPE, bytes);
                relist(manifest, DESIGN_ENVELOPE, bytes);
            });
            await assertFails(caseNotInPackage, CODES.INCONSISTENT_PACKAGE, { entryPath: DESIGN_ENVELOPE });

            const withoutResult = repack(({ manifest }) => {
                manifest.designs = manifest.designs.filter(design => design.designUuid !== DESIGN_UUID);
            });
            await assertFails(withoutResult, CODES.INCONSISTENT_PACKAGE, { entryPath: DESIGN_ENVELOPE });

            const leftOutWithEntries = repack(({ manifest }) => {
                manifest.designs[0] = {
                    designUuid:   DESIGN_UUID,
                    title:        "Exported after all",
                    exported:     false,
                    storedFormat: "unknown",
                    errors:       [{ code: "invalid-document", path: "" }],
                };
            });
            await assertFails(leftOutWithEntries, CODES.INCONSISTENT_PACKAGE, { entryPath: "manifest.json" });

            const twoResults = repack(({ manifest }) => {
                manifest.designs.find(design => design.designUuid === LEFT_OUT_DESIGN_UUID).designUuid = DESIGN_UUID;
            });
            await assertFails(twoResults, CODES.INCONSISTENT_PACKAGE, { entryPath: "manifest.json" });
        });

        it("checks every listed sha256, ignored entries included", async () => {
            const filePath = repack(({ files }) => {
                const page = Buffer.from(files.get(PAGE_2));
                page[0] ^= 0xff;
                files.set(PAGE_2, page);
            });
            await assertFails(filePath, CODES.ENTRY_CHECKSUM_MISMATCH, { entryPath: PAGE_2 });
        });

        it("accepts entries without byteCount and sha256", async () => {
            const filePath = repack(({ manifest }) => {
                for (const entry of manifest.entries) {
                    delete entry.byteCount;
                    delete entry.sha256;
                }
            });
            const read = await readTakeoutPackage(filePath);
            assert.equal(read.counts.cases, 1);
            const chunks = await collect(read.openEntryStream(CASE_PDF));
            assert.equal(sha256Of(Buffer.concat(chunks)),
                sha256Of(fs.readFileSync(path.join(root, "source", CASE_UUID, "case.pdf"))));
        });
    });
});
