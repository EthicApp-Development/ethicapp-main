// Takeout packages for the package reader tests (#1462): a v2 package made by
// the takeout export's own assembly (takeout-package-builder.js) with fake
// builders, a v1 package written with the export's zip writer from the
// canonical v1 examples, a repacker that changes a package entry by entry,
// and a raw zip writer for archives the export would never write (lying
// sizes, unsafe names, duplicates). This file is a test helper, not a test:
// its name does not end in .node-test.mjs.
import { Buffer } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { URL } from "node:url";
import { crc32 } from "node:zlib";
import { deflateSync, unzipSync } from "fflate";

import { GENERIC_ACTIVITY_FORMAT } from "../../takeout/activity-exporter.js";
import { packageRepresentation } from "../../takeout/content-cases.js";
import { createTakeoutPackageBuilder } from "../../takeout/takeout-package-builder.js";
import { createZipFileWriter } from "../../takeout/zip-file-writer.js";
import {
    completeDesignV2,
    leftoverDesignV1,
} from "../../takeout/__tests__/takeout-design-fixtures.mjs";

const EXAMPLES_URL = new URL("../../../../../canonical-schemas/takeout/examples/", import.meta.url);

/** A canonical example document, a fresh copy on each call. */
export function example(relativePath) {
    return JSON.parse(fs.readFileSync(new URL(relativePath, EXAMPLES_URL), "utf8"));
}

export const BASE_URL = "https://ethicapp.example.org";
export const CASE_UUID = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
export const DESIGN_UUID = "8d0f6a2c-1b3e-4f5a-8c7d-9e0f1a2b3c4d";
export const REFERENCED_DESIGN_UUID = "c4a1e7b2-6f3d-4a8e-9b0c-2d1e3f4a5b6c";
export const LEFT_OUT_DESIGN_UUID = "e6c3a9d4-8b5f-4c0a-9d2e-4f3a5b6c7d8e";
const NOW = Date.parse("2026-12-20T10:15:00.000Z");

const silentLogger = { info() {}, warn() {}, error() {} };

// A representation as the PDF render worker stores it, with two pages.
function storedRepresentation(uuid) {
    const page = number => ({
        sequenceNumber: number,
        pageNumber:     number,
        contentType:    "image/png",
        width:          1275,
        height:         1650,
        url:            `/uploads/cases/17/rendered/page-${number}.png`,
        packagePath:    `rendered/page-${number}.png`,
        storagePath:    `/uploads/cases/17/rendered/page-${number}.png`,
        sha256:         "a".repeat(64),
        byteCount:      2048,
    });
    return {
        schemaVersion: "case-document-representation/v1",
        kind:          "ethical_case_document",
        metadata:      {
            caseUuid:  uuid,
            title:     "El caso del puente",
            author:    { firstname: "Ana", lastname: "Rojas", email: "ana@example.org" },
            createdAt: "2026-03-02T14:05:00.000Z",
            updatedAt: "2026-03-10T09:30:00.000Z",
            source:    {
                format:      "pdf",
                contentType: "application/pdf",
                sha256:      "b".repeat(64),
                byteCount:   4096,
                pageCount:   2,
                storagePath: "/uploads/cases/17/case.pdf",
                packagePath: "source/case.pdf",
            },
            imageRepresentation: {
                status:      "completed",
                format:      "png",
                resolution:  { dpi: 150, unit: "dpi" },
                generatedAt: "2026-03-10T09:31:00.000Z",
                renderer:    "poppler-utils pdftoppm",
            },
        },
        content: {
            text: {
                contentType: "text/plain",
                content:     "El caso del puente...",
                extractedAt: "2026-03-10T09:31:00.000Z",
                extractor:   "poppler-utils pdftotext -layout",
                sha256:      "c".repeat(64),
            },
            images: [page(1), page(2)],
        },
    };
}

/** PDF bytes of `size` bytes: a PDF header followed by random bytes. */
export function pdfBytes(size) {
    const header = Buffer.from("%PDF-1.7\n");
    return Buffer.concat([header, randomBytes(Math.max(0, size - header.length))]);
}

/**
 * The entries of the case `CASE_UUID` as the case builder lists them, with
 * its PDF (`pdfSize` bytes), representation and two pages written under
 * `root`.
 */
function caseEntries(root, { pdfSize, representationFormat = "ethicapp-takeout/v2" }) {
    const directory = `cases/${CASE_UUID}`;
    const sourceDirectory = path.join(root, "source", CASE_UUID);
    fs.mkdirSync(path.join(sourceDirectory, "rendered"), { recursive: true });
    const pdfFile = path.join(sourceDirectory, "case.pdf");
    fs.writeFileSync(pdfFile, pdfBytes(pdfSize));
    const pages = [1, 2].map((number) => {
        const sourceFile = path.join(sourceDirectory, "rendered", `page-${number}.png`);
        fs.writeFileSync(sourceFile, randomBytes(2048));
        return {
            path:      `${directory}/rendered/page-${number}.png`,
            kind:      "case_rendered_page",
            mediaType: "image/png",
            sourceFile,
        };
    });
    const envelope = example("takeout-case-envelope-v1/own-case.json");
    envelope.files = {
        pdf:            `${directory}/source/case.pdf`,
        representation: `${directory}/representation.json`,
        renderedPages:  pages.map(page => page.path),
    };
    const representation = packageRepresentation(storedRepresentation(CASE_UUID), {
        exportedAt: new Date(NOW).toISOString(),
        baseUrl:    BASE_URL,
    });
    representation.metadata.export.packageFormat = representationFormat;
    return [
        { path: `${directory}/envelope.json`, kind: "case_envelope", mediaType: "application/json", document: envelope },
        { path: `${directory}/source/case.pdf`, kind: "case_pdf", mediaType: "application/pdf", sourceFile: pdfFile },
        { path: `${directory}/representation.json`, kind: "case_representation", mediaType: "application/json", document: representation },
        ...pages,
    ];
}

// The v2 design builder's result: one exported design on the case, one left
// out.
function designResultV2(document) {
    const envelope = example("takeout-design-envelope-v2/design-with-own-case.json");
    envelope.title = document.title;
    return {
        entries: [
            { path: `designs/${DESIGN_UUID}/envelope.json`, kind: "design_envelope", mediaType: "application/json", document: envelope },
            { path: envelope.document, kind: "design_document", mediaType: "application/json", document },
        ],
        designs: [
            {
                designUuid:         DESIGN_UUID,
                title:              document.title,
                exported:           true,
                document:           envelope.document,
                storedFormat:       "ethicapp-design/v2",
                upgradeWarnings:    [],
                complete:           true,
                completenessErrors: [],
            },
            {
                designUuid:   LEFT_OUT_DESIGN_UUID,
                title:        "Old design",
                exported:     false,
                storedFormat: "unknown",
                errors:       [{ code: "invalid-document", path: "" }],
            },
        ],
    };
}

/**
 * Writes an ethicapp-takeout/v2 package with the export's assembly: one case
 * with its PDF, representation and two pages, one exported design, one design
 * left out and one activity.
 * @param {string} root - A temporary directory.
 * @param {{ pdfSize?: number, designDocument?: object }} [options]
 * @returns {Promise<string>} The package path.
 */
export async function writeV2Package(root, { pdfSize = 4096, designDocument = completeDesignV2() } = {}) {
    const outputPath = path.join(root, "takeout-v2.zip");
    const build = createTakeoutPackageBuilder({
        baseUrl:     BASE_URL,
        dbQuery:     async () => [{ firstname: "Ana", lastname: "Rojas", name: "Ana Rojas" }],
        uploadsPath: root,
        now:         () => NOW,
        logger:      silentLogger,
        builders:    {
            buildCaseEntries:   async () => ({ entries: caseEntries(root, { pdfSize }) }),
            buildDesignEntries: async () => designResultV2(designDocument),
        },
        activityExporter: {
            format:               GENERIC_ACTIVITY_FORMAT,
            schemaFile:           "takeout/ethicapp-activity-export-v2.schema.json",
            buildActivityEntries: async () => ({
                entries: [{
                    path:      "activities/1/activity.json",
                    kind:      "activity_document",
                    mediaType: "application/json",
                    document:  example("ethicapp-activity-export-v2/team-discussion.json"),
                }],
            }),
        },
    });
    await build({ request: { id: "5d1c3f9e-2a4b-4c6d-8e0f-1a2b3c4d5e6f", userId: 7 }, outputPath });
    return outputPath;
}

const serialize = document => Buffer.from(`${JSON.stringify(document, null, 2)}\n`, "utf8");

/**
 * Writes an ethicapp-takeout/v1 package as the v1 export wrote it, from the
 * canonical v1 examples: one case, a design on it, a design on another
 * teacher's case (both legacy v1 documents) and one v1 activity. The
 * representation's manifest entry has no byteCount or sha256, which v1 makes
 * optional.
 * @param {string} root - A temporary directory.
 * @returns {Promise<string>} The package path.
 */
export async function writeV1Package(root) {
    const outputPath = path.join(root, "takeout-v1.zip");
    const writer = createZipFileWriter(outputPath, { mtime: new Date(NOW) });
    const listed = [];
    for (const entry of caseEntries(root, { pdfSize: 4096, representationFormat: "ethicapp-takeout/v1" })) {
        const written = entry.document
            ? await writer.addBytes(entry.path, serialize(entry.document))
            : await writer.addFile(entry.path, entry.sourceFile);
        const record = { path: entry.path, kind: entry.kind, mediaType: entry.mediaType };
        listed.push(entry.kind === "case_representation" ? record : { ...record, ...written });
    }
    const designs = [
        ["takeout-design-envelope-v1/design-with-own-case.json", leftoverDesignV1()],
        ["takeout-design-envelope-v1/design-with-referenced-case.json", leftoverDesignV1({ author: "Pedro Soto" })],
    ];
    const designValidations = [];
    for (const [envelopeExample, document] of designs) {
        const envelope = example(envelopeExample);
        const envelopePath = `designs/${envelope.designUuid}/envelope.json`;
        listed.push({ path: envelopePath, kind: "design_envelope", mediaType: "application/json",
            ...await writer.addBytes(envelopePath, serialize(envelope)) });
        listed.push({ path: envelope.document, kind: "design_document", mediaType: "application/json",
            ...await writer.addBytes(envelope.document, serialize(document)) });
        designValidations.push({
            designUuid: envelope.designUuid,
            document:   envelope.document,
            schema:     "ethicapp-v1.schema.json",
            valid:      true,
            errors:     [],
        });
    }
    listed.push({ path: "activities/1/activity.json", kind: "activity_document", mediaType: "application/json",
        ...await writer.addBytes("activities/1/activity.json",
            serialize(example("ethicapp-activity-export-v1/semantic-differential.json"))) });
    const manifest = {
        schemaVersion: "takeout-manifest/v1",
        kind:          "ethicapp_takeout_manifest",
        format:        "ethicapp-takeout/v1",
        generatedAt:   new Date(NOW).toISOString(),
        source:        { baseUrl: BASE_URL },
        teacher:       { name: "Ana Rojas" },
        entries:       listed,
        designValidations,
    };
    await writer.addBytes("manifest.json", serialize(manifest));
    await writer.finish();
    return outputPath;
}

export const sha256Of = bytes => createHash("sha256").update(bytes).digest("hex");

/**
 * Writes a zip with full control over its records.
 * @param {string} outputPath
 * @param {Array<{
 *   name: string|Buffer, data: Uint8Array, method?: 0|8,
 *   compressedData?: Uint8Array, declaredSize?: number,
 *   declaredCompressedSize?: number, crc?: number,
 * }>} entries - `method` is 8 (deflated) by default; `compressedData`
 *     replaces the bytes written for `data`; the declared fields replace
 *     what the central directory and local header say.
 * @returns {string} outputPath
 */
export function writeRawZip(outputPath, entries) {
    const parts = [];
    const central = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.isBuffer(entry.name) ? entry.name : Buffer.from(entry.name, "utf8");
        const method = entry.method ?? 8;
        const data = Buffer.from(entry.data);
        const compressed = Buffer.from(entry.compressedData ?? (method === 8 ? deflateSync(data) : data));
        const crc = entry.crc ?? crc32(data);
        const size = entry.declaredSize ?? data.length;
        const compressedSize = entry.declaredCompressedSize ?? compressed.length;

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(method, 8);
        local.writeUInt32LE(crc >>> 0, 14);
        local.writeUInt32LE(compressedSize, 18);
        local.writeUInt32LE(size, 22);
        local.writeUInt16LE(name.length, 26);
        parts.push(local, name, compressed);

        const record = Buffer.alloc(46);
        record.writeUInt32LE(0x02014b50, 0);
        record.writeUInt16LE(20, 4);
        record.writeUInt16LE(20, 6);
        record.writeUInt16LE(0x0800, 8);
        record.writeUInt16LE(method, 10);
        record.writeUInt32LE(crc >>> 0, 16);
        record.writeUInt32LE(compressedSize, 20);
        record.writeUInt32LE(size, 24);
        record.writeUInt16LE(name.length, 28);
        record.writeUInt32LE(offset, 42);
        central.push(record, name);
        offset += local.length + name.length + compressed.length;
    }
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    fs.writeFileSync(outputPath, Buffer.concat([...parts, directory, end]));
    return outputPath;
}

/**
 * Rewrites a package with writeRawZip after `change` edits it: `files` maps
 * each entry path to its bytes (manifest.json excluded), `manifest` is the
 * parsed manifest. `change` may return extra raw entries to append, and
 * `methodOf(path)` chooses each entry's compression (JSON deflated, the rest
 * stored, as the export does).
 * @param {string} sourcePath
 * @param {string} outputPath
 * @param {(package: { files: Map<string, Uint8Array>, manifest: object }) => (void|Array<object>)} change
 * @returns {string} outputPath
 */
export function repackPackage(sourcePath, outputPath, change = () => {}) {
    const unzipped = unzipSync(fs.readFileSync(sourcePath));
    const manifest = JSON.parse(Buffer.from(unzipped["manifest.json"]).toString("utf8"));
    const files = new Map(Object.entries(unzipped).filter(([name]) => name !== "manifest.json"));
    const extra = change({ files, manifest }) ?? [];
    const entries = [...files].map(([name, data]) => ({
        name,
        data,
        method: name.endsWith(".json") ? 8 : 0,
    }));
    entries.push({ name: "manifest.json", data: serialize(manifest), method: 8 }, ...extra);
    return writeRawZip(outputPath, entries);
}

/** Updates the manifest record of `entryPath` to the given bytes. */
export function relist(manifest, entryPath, bytes) {
    const record = manifest.entries.find(entry => entry.path === entryPath);
    record.byteCount = bytes.length;
    record.sha256 = sha256Of(bytes);
}

export { serialize };
