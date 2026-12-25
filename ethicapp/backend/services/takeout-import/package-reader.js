import fs from "node:fs";
import { Readable } from "node:stream";

import { PACKAGE_READ_ERROR_CODES as CODES, PackageReadError } from "./package-errors.js";
import {
    READ_JSON_KINDS,
    assertValidManifest,
    buildPackageView,
    indexManifestEntries,
    packageFormatOf,
} from "./package-documents.js";
import { MANIFEST_PATH, classifyEntryPath } from "./package-layout.js";
import { resolvePackageLimits } from "./package-limits.js";
import { readZipDirectory } from "./zip-directory.js";
import { readEntryChunks } from "./zip-entry-reader.js";

/**
 * The takeout package reader (#1462, epic #1460): reads an uploaded
 * `ethicapp-takeout/v1` or `v2` package from a file and validates it
 * completely before the import writes anything.
 *
 * 1. The file's size against the package size limit (the upload's, #1461).
 * 2. The zip's central directory, its entry names and their declared sizes,
 *    before anything is inflated (zip-directory.js, package-limits.js).
 * 3. manifest.json: JSON, a supported `format` (UNSUPPORTED_FORMAT
 *    otherwise), then the manifest schema of that format.
 * 4. Every zip entry has a path of the layout and is listed in the manifest,
 *    and every manifest entry is in the zip, with the `byteCount` the zip
 *    declares when the manifest gives one.
 * 5. Every entry is read once, inflated under the limits, and checked
 *    against its CRC-32, its declared size and the manifest's `byteCount`
 *    and `sha256` (zip-entry-reader.js). Envelopes and design documents are
 *    kept in memory and parsed; PDFs, pages, representations and activity
 *    documents are only checked and dropped.
 * 6. The documents validate and agree with each other
 *    (package-documents.js).
 *
 * The first failure stops the read with a PackageReadError: one code and,
 * when it helps, the entry path. On success the caller gets the documents,
 * the counts of what the import will process, and `openEntryStream`, which
 * streams an entry such as a case's PDF out of the zip on demand, checking
 * it again as it goes.
 */

function isSystemError(error) {
    return typeof error?.syscall === "string";
}

function notReadable(cause) {
    return new PackageReadError(CODES.PACKAGE_NOT_READABLE, { cause });
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

async function drain(chunks) {
    for await (const chunk of chunks) {
        void chunk;
    }
}

// Reads a JSON entry into memory, under the JSON entry limit. A parse error
// is reported with `invalidCode` and without its message, which quotes the
// text.
async function readJsonEntry(handle, zipEntry, record, limits, invalidCode) {
    if (zipEntry.uncompressedSize > limits.maxJsonEntryBytes) {
        throw new PackageReadError(CODES.ENTRY_TOO_LARGE, { entryPath: zipEntry.path });
    }
    const chunks = [];
    for await (const chunk of readEntryChunks(handle, zipEntry, record)) {
        chunks.push(chunk);
    }
    try {
        return JSON.parse(utf8.decode(Buffer.concat(chunks)));
    } catch {
        throw new PackageReadError(invalidCode, { entryPath: zipEntry.path });
    }
}

// Every zip entry is listed in the manifest, and every manifest entry is in
// the zip, with the size the zip declares.
function matchEntries(zipEntries, zipByPath, listed) {
    for (const entry of zipEntries) {
        if (entry.path !== MANIFEST_PATH && !classifyEntryPath(entry.path)) {
            throw new PackageReadError(CODES.INVALID_ENTRY_PATH, { entryPath: entry.path });
        }
    }
    for (const entry of zipEntries) {
        if (entry.path !== MANIFEST_PATH && !listed.has(entry.path)) {
            throw new PackageReadError(CODES.ENTRY_NOT_IN_MANIFEST, { entryPath: entry.path });
        }
    }
    for (const [entryPath, record] of listed) {
        const zipEntry = zipByPath.get(entryPath);
        if (!zipEntry) {
            throw new PackageReadError(CODES.ENTRY_MISSING_FROM_PACKAGE, { entryPath });
        }
        if (record.byteCount !== undefined && record.byteCount !== zipEntry.uncompressedSize) {
            throw new PackageReadError(CODES.ENTRY_SIZE_MISMATCH, { entryPath });
        }
    }
}

async function readValidatedPackage(handle, limits, validate) {
    const { size } = await handle.stat();
    if (size > limits.maxPackageBytes) {
        throw new PackageReadError(CODES.PACKAGE_TOO_LARGE);
    }
    const zipEntries = await readZipDirectory(handle, size, limits);
    const zipByPath = new Map(zipEntries.map(entry => [entry.path, entry]));

    const manifestEntry = zipByPath.get(MANIFEST_PATH);
    if (!manifestEntry) {
        throw new PackageReadError(CODES.MANIFEST_MISSING);
    }
    const manifest = await readJsonEntry(handle, manifestEntry, {}, limits, CODES.INVALID_MANIFEST);
    const format = packageFormatOf(manifest);
    assertValidManifest(format, manifest);
    const listed = indexManifestEntries(manifest);
    matchEntries(zipEntries, zipByPath, listed);

    const documents = new Map();
    const inFileOrder = zipEntries
        .filter(entry => entry.path !== MANIFEST_PATH)
        .sort((left, right) => left.dataOffset - right.dataOffset);
    for (const zipEntry of inFileOrder) {
        const record = listed.get(zipEntry.path);
        if (READ_JSON_KINDS.has(record.kind)) {
            documents.set(zipEntry.path,
                await readJsonEntry(handle, zipEntry, record, limits, CODES.INVALID_JSON));
        } else {
            await drain(readEntryChunks(handle, zipEntry, record));
        }
    }

    const view = buildPackageView({ format, manifest, documents, validate });
    return { format, manifest, ...view, zipByPath, listed };
}

/**
 * Streams one entry of a package already read, checking it again as it goes
 * (its size, CRC-32 and the manifest's `byteCount` and `sha256`): the file
 * may have changed since. The stream fails with a PackageReadError.
 */
function entryStream(filePath, zipEntry, record) {
    async function* chunks() {
        let handle;
        try {
            handle = await fs.promises.open(filePath, "r");
        } catch (cause) {
            throw notReadable(cause);
        }
        try {
            yield* readEntryChunks(handle, zipEntry, record);
        } catch (error) {
            throw isSystemError(error) ? notReadable(error) : error;
        } finally {
            await handle.close();
        }
    }
    return Readable.from(chunks(), { objectMode: false });
}

/**
 * Reads and validates a takeout package.
 * @param {string} filePath - The uploaded package.
 * @param {Object} [options]
 * @param {number} [options.maxPackageBytes] - The package size limit, the
 *     upload's (#1461); 100 MiB by default (package-limits.js). The
 *     uncompressed size limit follows from it.
 * @param {Object} [options.limits] - Overrides of the other limits
 *     (resolvePackageLimits), for tests.
 * @param {Function} [options.validateDesign] - The design validation of v2
 *     design documents, for tests (package-documents.js).
 * @returns {Promise<{
 *   format: "ethicapp-takeout/v1"|"ethicapp-takeout/v2",
 *   manifest: object,
 *   cases: Array<{ caseUuid: string, envelopePath: string, envelope: object,
 *     pdfPath: string|null }>,
 *   designs: Array<{ designUuid: string, envelopePath: string, envelope: object,
 *     documentPath: string, document: unknown, documentFormat: "ethicapp-design/v2"|"ethicapp-v1",
 *     manifestResult: object,
 *     validation: { shapeErrors: object[], completenessErrors: object[] }|null }>,
 *   leftOutDesigns: Array<{ designUuid: string, title: string|null, storedFormat: string,
 *     errors: object[] }>,
 *   counts: { cases: number, designs: number, leftOutDesigns: number, activities: number },
 *   openEntryStream: (entryPath: string) => import("stream").Readable,
 * }>}
 *   `counts.cases + counts.designs` is the number of items the import
 *   processes; designs left out and activities are only reported.
 * @throws {PackageReadError}
 */
export async function readTakeoutPackage(filePath, {
    maxPackageBytes,
    limits: overrides,
    validateDesign,
} = {}) {
    const limits = resolvePackageLimits({ maxPackageBytes, overrides });
    let handle;
    try {
        handle = await fs.promises.open(filePath, "r");
    } catch (cause) {
        throw notReadable(cause);
    }
    let read;
    try {
        read = await readValidatedPackage(handle, limits, validateDesign);
    } catch (error) {
        throw isSystemError(error) ? notReadable(error) : error;
    } finally {
        await handle.close();
    }

    const { zipByPath, listed, ...view } = read;
    return {
        ...view,
        openEntryStream(entryPath) {
            const record = listed.get(entryPath);
            if (!record) {
                throw new PackageReadError(CODES.ENTRY_MISSING_FROM_PACKAGE, { entryPath });
            }
            return entryStream(filePath, zipByPath.get(entryPath), record);
        },
    };
}
