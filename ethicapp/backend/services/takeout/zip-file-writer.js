import { createHash } from "crypto";
import fs from "fs";
import { once } from "events";
import { finished } from "stream/promises";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";

/**
 * Writes a zip archive to a file as a stream, with fflate (#1302, epic #1296,
 * review decisions 4 and 5), one entry after another: no entry and no copied
 * file is held in memory whole, and the writer waits for the file stream to
 * drain before it reads more.
 *
 * - `addBytes` stores an in-memory entry (a JSON document), deflated by
 *   default.
 * - `addFile` copies a file chunk by chunk, stored without compression (PDFs
 *   and PNGs are already compressed).
 * - Both return the entry's uncompressed `byteCount` and `sha256`, for the
 *   manifest.
 * - `finish` writes the central directory and closes the file; `abort`
 *   closes it without finishing. The caller deletes an aborted file.
 *
 * Entries are written with data descriptors (their sizes follow their data),
 * and fflate switches to Zip64 records when a size needs them.
 */

const DEFLATE_LEVEL = 6;
const READ_CHUNK_BYTES = 64 * 1024;

/**
 * @param {string} outputPath - The file to create (truncated if it exists).
 * @param {Object} [options]
 * @param {Date} [options.mtime] - The modification time of every entry.
 * @param {Object} [options.fileSystem] - `fs` (createWriteStream and
 *     createReadStream), or a fake.
 */
export function createZipFileWriter(outputPath, { mtime = new Date(), fileSystem = fs } = {}) {
    const output = fileSystem.createWriteStream(outputPath);
    const pending = [];
    let zipError = null;
    let outputError = null;
    let ended = false;
    let closed = false;

    output.on("error", (error) => {
        outputError ??= error;
    });

    const zip = new Zip((error, chunk, final) => {
        if (error) {
            zipError ??= error;
            return;
        }
        pending.push(chunk);
        if (final) {
            ended = true;
        }
    });

    function assertUsable() {
        if (closed) {
            throw new Error("The zip writer is closed.");
        }
        if (zipError || outputError) {
            throw zipError || outputError;
        }
    }

    // Writes what fflate produced so far, waiting for the file to drain.
    async function flush() {
        while (pending.length > 0) {
            assertUsable();
            const chunk = pending.shift();
            if (!output.write(chunk)) {
                await once(output, "drain");
            }
        }
        assertUsable();
    }

    function entryStream(name, compress) {
        const entry = compress
            ? new ZipDeflate(name, { level: DEFLATE_LEVEL })
            : new ZipPassThrough(name);
        entry.mtime = mtime;
        zip.add(entry);
        return entry;
    }

    return {
        /**
         * @param {string} name - The entry's path in the zip.
         * @param {Uint8Array} bytes
         * @param {{ compress?: boolean }} [options]
         * @returns {Promise<{ byteCount: number, sha256: string }>}
         */
        async addBytes(name, bytes, { compress = true } = {}) {
            assertUsable();
            const entry = entryStream(name, compress);
            entry.push(bytes, true);
            await flush();
            return {
                byteCount: bytes.length,
                sha256:    createHash("sha256").update(bytes).digest("hex"),
            };
        },

        /**
         * @param {string} name - The entry's path in the zip.
         * @param {string} sourcePath - The file to copy.
         * @returns {Promise<{ byteCount: number, sha256: string }>}
         */
        async addFile(name, sourcePath) {
            assertUsable();
            const input = fileSystem.createReadStream(sourcePath, {
                highWaterMark: READ_CHUNK_BYTES,
            });
            const hash = createHash("sha256");
            let byteCount = 0;
            let entry = null;
            try {
                for await (const chunk of input) {
                    // The entry starts with the first chunk read, so that a
                    // file that cannot be opened leaves the archive as it was.
                    entry ??= entryStream(name, false);
                    hash.update(chunk);
                    byteCount += chunk.length;
                    entry.push(chunk, false);
                    await flush();
                }
            } finally {
                input.destroy();
            }
            entry ??= entryStream(name, false);
            entry.push(new Uint8Array(0), true);
            await flush();
            return { byteCount, sha256: hash.digest("hex") };
        },

        /** Writes the central directory and closes the file. */
        async finish() {
            assertUsable();
            zip.end();
            await flush();
            if (!ended) {
                throw new Error("The zip archive did not end.");
            }
            closed = true;
            output.end();
            await finished(output);
        },

        /** Closes the file without finishing the archive. */
        async abort() {
            if (closed) {
                return;
            }
            closed = true;
            zip.terminate();
            output.destroy();
            await finished(output).catch(() => {});
        },
    };
}
