import { PACKAGE_READ_ERROR_CODES as CODES, PackageReadError } from "./package-errors.js";
import { isSafeEntryPath } from "./package-layout.js";
import { MAX_ENTRY_PATH_BYTES } from "./package-limits.js";

/**
 * Reads the central directory of a zip file and checks it before any entry
 * is inflated (#1462): the archive's structure, the entry names, and the
 * declared sizes against the reader's limits. The file is read through a
 * `fs.promises` FileHandle, a few records at a time; nothing is inflated.
 *
 * Supported: a single-disk archive without Zip64 and without encryption,
 * whose entries are stored or deflated, as the takeout export writes it
 * (services/takeout/zip-file-writer.js). Anything else is INVALID_ZIP. The
 * central directory must end where the end of central directory record
 * starts, and that record and its comment must end the file; entries may not
 * overlap, so no byte of the file is inflated twice.
 */

const END_OF_DIRECTORY_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;

const END_OF_DIRECTORY_BYTES = 22;
const ZIP64_LOCATOR_BYTES = 20;
const MAX_COMMENT_BYTES = 0xffff;
const CENTRAL_HEADER_BYTES = 46;
const LOCAL_HEADER_BYTES = 30;
// Room for the extra field and comment of a central directory record, on top
// of its name; fflate writes neither.
const MAX_CENTRAL_RECORD_EXTRAS = 1024;

const FLAG_ENCRYPTED = 0x0001;
const FLAG_STRONG_ENCRYPTION = 0x0040;

export const METHOD_STORED = 0;
export const METHOD_DEFLATED = 8;

const utf8 = new TextDecoder("utf-8", { fatal: true });

function invalidZip(cause) {
    return new PackageReadError(CODES.INVALID_ZIP, cause ? { cause } : {});
}

/** Reads exactly `length` bytes at `position`, or fails with INVALID_ZIP. */
export async function readExactly(handle, position, length) {
    const buffer = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
        const { bytesRead } = await handle.read(buffer, offset, length - offset, position + offset);
        if (bytesRead === 0) {
            throw invalidZip();
        }
        offset += bytesRead;
    }
    return buffer;
}

async function findEndOfDirectory(handle, fileSize) {
    if (fileSize < END_OF_DIRECTORY_BYTES) {
        throw invalidZip();
    }
    const tailLength = Math.min(fileSize, END_OF_DIRECTORY_BYTES + MAX_COMMENT_BYTES);
    const tailStart = fileSize - tailLength;
    const tail = await readExactly(handle, tailStart, tailLength);
    // The record whose comment reaches exactly the end of the file.
    for (let offset = tailLength - END_OF_DIRECTORY_BYTES; offset >= 0; offset -= 1) {
        if (tail.readUInt32LE(offset) === END_OF_DIRECTORY_SIGNATURE
            && offset + END_OF_DIRECTORY_BYTES + tail.readUInt16LE(offset + 20) === tailLength) {
            const record = tail.subarray(offset, offset + END_OF_DIRECTORY_BYTES);
            const locatorOffset = offset - ZIP64_LOCATOR_BYTES;
            const zip64 = locatorOffset >= 0
                && tail.readUInt32LE(locatorOffset) === ZIP64_LOCATOR_SIGNATURE;
            return { record, recordOffset: tailStart + offset, zip64 };
        }
    }
    throw invalidZip();
}

function parseEndOfDirectory({ record, recordOffset, zip64 }) {
    const disk = record.readUInt16LE(4);
    const directoryDisk = record.readUInt16LE(6);
    const entriesOnDisk = record.readUInt16LE(8);
    const entryCount = record.readUInt16LE(10);
    const directorySize = record.readUInt32LE(12);
    const directoryOffset = record.readUInt32LE(16);
    if (zip64 || entryCount === 0xffff
        || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
        throw invalidZip();
    }
    if (disk !== 0 || directoryDisk !== 0 || entriesOnDisk !== entryCount) {
        throw invalidZip();
    }
    if (directoryOffset + directorySize !== recordOffset) {
        throw invalidZip();
    }
    return { entryCount, directorySize, directoryOffset };
}

function decodeName(bytes) {
    try {
        return utf8.decode(bytes);
    } catch {
        return null;
    }
}

// Checks the declared sizes of one entry against the limits.
function checkDeclaredSizes(entry, limits) {
    if (entry.method === METHOD_STORED && entry.compressedSize !== entry.uncompressedSize) {
        throw invalidZip();
    }
    if (entry.uncompressedSize > limits.maxEntryBytes) {
        throw new PackageReadError(CODES.ENTRY_TOO_LARGE, { entryPath: entry.path });
    }
    if (entry.uncompressedSize > limits.ratioCheckMinBytes
        && entry.uncompressedSize > entry.compressedSize * limits.maxCompressionRatio) {
        throw new PackageReadError(CODES.COMPRESSION_RATIO_TOO_HIGH, { entryPath: entry.path });
    }
}

function parseCentralRecords(directory, entryCount, limits) {
    const entries = [];
    const seen = new Set();
    let uncompressedTotal = 0;
    let offset = 0;
    for (let index = 0; index < entryCount; index += 1) {
        if (offset + CENTRAL_HEADER_BYTES > directory.length
            || directory.readUInt32LE(offset) !== CENTRAL_HEADER_SIGNATURE) {
            throw invalidZip();
        }
        const flags = directory.readUInt16LE(offset + 8);
        const method = directory.readUInt16LE(offset + 10);
        const crc32 = directory.readUInt32LE(offset + 16);
        const compressedSize = directory.readUInt32LE(offset + 20);
        const uncompressedSize = directory.readUInt32LE(offset + 24);
        const nameLength = directory.readUInt16LE(offset + 28);
        const extraLength = directory.readUInt16LE(offset + 30);
        const commentLength = directory.readUInt16LE(offset + 32);
        const startDisk = directory.readUInt16LE(offset + 34);
        const localHeaderOffset = directory.readUInt32LE(offset + 42);
        const nameStart = offset + CENTRAL_HEADER_BYTES;
        const recordEnd = nameStart + nameLength + extraLength + commentLength;
        if (recordEnd > directory.length) {
            throw invalidZip();
        }
        if ((flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) !== 0
            || (method !== METHOD_STORED && method !== METHOD_DEFLATED)
            || startDisk !== 0
            || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff
            || localHeaderOffset === 0xffffffff) {
            throw invalidZip();
        }

        const nameBytes = directory.subarray(nameStart, nameStart + nameLength);
        const name = nameLength <= MAX_ENTRY_PATH_BYTES ? decodeName(nameBytes) : null;
        if (name === null || !isSafeEntryPath(name)) {
            throw new PackageReadError(CODES.INVALID_ENTRY_PATH, { entryPath: name });
        }
        if (seen.has(name)) {
            throw new PackageReadError(CODES.DUPLICATE_ENTRY, { entryPath: name });
        }
        seen.add(name);

        const entry = {
            path:      name,
            nameBytes: Buffer.from(nameBytes),
            method,
            crc32,
            compressedSize,
            uncompressedSize,
            localHeaderOffset,
        };
        checkDeclaredSizes(entry, limits);
        uncompressedTotal += uncompressedSize;
        if (uncompressedTotal > limits.maxUncompressedBytes) {
            throw new PackageReadError(CODES.UNCOMPRESSED_SIZE_TOO_LARGE);
        }
        entries.push(entry);
        offset = recordEnd;
    }
    if (offset !== directory.length) {
        throw invalidZip();
    }
    return entries;
}

// Reads each entry's local header, which must agree with the central
// directory, and finds where its data starts. Entries must not overlap.
async function locateEntryData(handle, entries, directoryOffset) {
    const byOffset = [...entries]
        .sort((left, right) => left.localHeaderOffset - right.localHeaderOffset);
    let previousEnd = 0;
    for (const entry of byOffset) {
        if (entry.localHeaderOffset < previousEnd) {
            throw invalidZip();
        }
        const header = await readExactly(handle, entry.localHeaderOffset, LOCAL_HEADER_BYTES);
        if (header.readUInt32LE(0) !== LOCAL_HEADER_SIGNATURE
            || (header.readUInt16LE(6) & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) !== 0
            || header.readUInt16LE(8) !== entry.method) {
            throw invalidZip();
        }
        const nameLength = header.readUInt16LE(26);
        const extraLength = header.readUInt16LE(28);
        const nameOffset = entry.localHeaderOffset + LOCAL_HEADER_BYTES;
        const name = await readExactly(handle, nameOffset, nameLength);
        if (!name.equals(entry.nameBytes)) {
            throw invalidZip();
        }
        entry.dataOffset = entry.localHeaderOffset + LOCAL_HEADER_BYTES + nameLength + extraLength;
        const dataEnd = entry.dataOffset + entry.compressedSize;
        if (dataEnd > directoryOffset) {
            throw invalidZip();
        }
        previousEnd = dataEnd;
    }
}

/**
 * The entries of a zip file, checked.
 * @param {import("fs").promises.FileHandle} handle
 * @param {number} fileSize
 * @param {ReturnType<import("./package-limits.js").resolvePackageLimits>} limits
 * @returns {Promise<Array<{
 *   path: string, method: number, crc32: number, compressedSize: number,
 *   uncompressedSize: number, localHeaderOffset: number, dataOffset: number,
 * }>>} In central directory order.
 * @throws {PackageReadError}
 */
export async function readZipDirectory(handle, fileSize, limits) {
    const end = parseEndOfDirectory(await findEndOfDirectory(handle, fileSize));
    if (end.entryCount > limits.maxEntryCount) {
        throw new PackageReadError(CODES.TOO_MANY_ENTRIES);
    }
    const maxRecordBytes = CENTRAL_HEADER_BYTES + MAX_ENTRY_PATH_BYTES + MAX_CENTRAL_RECORD_EXTRAS;
    if (end.directorySize > end.entryCount * maxRecordBytes) {
        throw invalidZip();
    }
    const directory = await readExactly(handle, end.directoryOffset, end.directorySize);
    const entries = parseCentralRecords(directory, end.entryCount, limits);
    await locateEntryData(handle, entries, end.directoryOffset);
    for (const entry of entries) {
        delete entry.nameBytes;
    }
    return entries;
}
