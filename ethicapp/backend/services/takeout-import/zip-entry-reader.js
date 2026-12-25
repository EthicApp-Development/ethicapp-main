import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { Inflate } from "fflate";

import { PACKAGE_READ_ERROR_CODES as CODES, PackageReadError } from "./package-errors.js";
import { METHOD_DEFLATED } from "./zip-directory.js";

/**
 * Reads one zip entry as a sequence of chunks, inflating it with fflate's
 * streaming Inflate (#1462). Memory stays bounded whatever the entry holds:
 *
 * - the compressed data is read READ_CHUNK_BYTES at a time;
 * - a deflated chunk is pushed to the inflater INFLATE_SLICE_BYTES at a
 *   time, so one push inflates to at most about 4 MiB (deflate expands at
 *   most about 1,032 times);
 * - the entry fails with INFLATED_SIZE_MISMATCH as soon as it inflates to
 *   more bytes than the central directory declares, which the reader has
 *   already checked against its limits: a zip that lies about its sizes is
 *   stopped while inflating, not after.
 *
 * Once the data ends, the entry must have exactly its declared size and its
 * CRC-32 (CORRUPT_ENTRY otherwise), and, when the caller passes them, the
 * manifest's `byteCount` (ENTRY_SIZE_MISMATCH) and `sha256`
 * (ENTRY_CHECKSUM_MISMATCH). A chunk is yielded before those final checks:
 * a caller that writes chunks somewhere discards what it wrote when the read
 * fails.
 */

export const READ_CHUNK_BYTES = 64 * 1024;
export const INFLATE_SLICE_BYTES = 4 * 1024;

/**
 * @param {import("fs").promises.FileHandle} handle
 * @param {{ path: string, method: number, crc32: number, compressedSize: number,
 *   uncompressedSize: number, dataOffset: number }} entry - From readZipDirectory.
 * @param {Object} [expected] - The manifest's record of the entry.
 * @param {number} [expected.byteCount]
 * @param {string} [expected.sha256]
 * @returns {AsyncGenerator<Uint8Array>}
 * @throws {PackageReadError}
 */
export async function* readEntryChunks(handle, entry, { byteCount, sha256 } = {}) {
    const entryPath = entry.path;
    const fail = code => new PackageReadError(code, { entryPath });
    const hash = createHash("sha256");
    const ready = [];
    let produced = 0;
    let checksum = 0;

    const accept = (chunk) => {
        if (chunk.length === 0) {
            return;
        }
        produced += chunk.length;
        if (produced > entry.uncompressedSize) {
            throw fail(CODES.INFLATED_SIZE_MISMATCH);
        }
        checksum = crc32(chunk, checksum);
        hash.update(chunk);
        ready.push(chunk);
    };

    const inflater = entry.method === METHOD_DEFLATED ? new Inflate(accept) : null;
    const inflate = (slice, final) => {
        try {
            inflater.push(slice, final);
        } catch (error) {
            throw error instanceof PackageReadError ? error : fail(CODES.CORRUPT_ENTRY);
        }
    };

    let position = entry.dataOffset;
    let remaining = entry.compressedSize;
    if (inflater && remaining === 0) {
        inflate(new Uint8Array(0), true);
    }
    while (remaining > 0) {
        const buffer = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, remaining));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
        if (bytesRead === 0) {
            throw fail(CODES.CORRUPT_ENTRY);
        }
        position += bytesRead;
        remaining -= bytesRead;
        const data = buffer.subarray(0, bytesRead);
        if (!inflater) {
            accept(data);
            yield ready.shift();
            continue;
        }
        for (let offset = 0; offset < data.length; offset += INFLATE_SLICE_BYTES) {
            const end = Math.min(offset + INFLATE_SLICE_BYTES, data.length);
            inflate(data.subarray(offset, end), remaining === 0 && end === data.length);
            while (ready.length > 0) {
                yield ready.shift();
            }
        }
    }

    if (produced !== entry.uncompressedSize) {
        throw fail(CODES.INFLATED_SIZE_MISMATCH);
    }
    if (checksum >>> 0 !== entry.crc32) {
        throw fail(CODES.CORRUPT_ENTRY);
    }
    if (byteCount !== undefined && byteCount !== produced) {
        throw fail(CODES.ENTRY_SIZE_MISMATCH);
    }
    if (sha256 !== undefined && sha256 !== hash.digest("hex")) {
        throw fail(CODES.ENTRY_CHECKSUM_MISMATCH);
    }
}
