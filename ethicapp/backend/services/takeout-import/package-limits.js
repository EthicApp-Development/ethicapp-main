/**
 * The limits the takeout package reader enforces (#1462, epic #1460).
 *
 * The package size limit belongs to the upload (#1461, epic decision 6: 100 MB
 * by default, adjustable per installation); the reader takes it as
 * `maxPackageBytes` and refuses a larger file. The other limits are constants
 * chosen against that default and against the largest real takeout known
 * when they were set, 16 MB:
 *
 * - A package is mostly PDFs and rendered PNG pages, which the export stores
 *   without compression, plus deflated JSON, which shrinks 5 to 10 times. Its
 *   uncompressed size stays close to its file size, so the reader accepts at
 *   most UNCOMPRESSED_TO_PACKAGE_FACTOR times the package size uncompressed:
 *   400 MiB for the default.
 * - MAX_ENTRY_COUNT, 10,000 entries: a case has an envelope, a PDF, a
 *   representation and one PNG per page, a design two entries and an
 *   activity one. 100 MB of pages of about 100 KB each are about 1,000
 *   entries, so the limit leaves ample room and keeps the central directory
 *   the reader holds in memory to a few megabytes.
 * - MAX_ENTRY_BYTES, 64 MiB uncompressed for any one entry: well above a case
 *   PDF, which the case upload caps at 5 MB, and below the package size.
 * - MAX_JSON_ENTRY_BYTES, 8 MiB for each JSON entry the reader holds in
 *   memory to parse it (the manifest, envelopes and design documents). A
 *   design document or an envelope is a few kilobytes, and the manifest of a
 *   package with 10,000 entries about 3 MB.
 * - MAX_COMPRESSION_RATIO, 100: an entry larger than RATIO_CHECK_MIN_BYTES
 *   (64 KiB) may not inflate to more than 100 times its compressed size.
 *   Pretty-printed JSON deflates 5 to 20 times; PDFs and PNGs are stored. A
 *   zip bomb reaches about 1,000.
 *
 * The limits are checked against the sizes the central directory declares
 * before anything is inflated, and again while inflating: an entry that
 * inflates to more bytes than declared is stopped as soon as it does.
 */

export const MIB = 1024 * 1024;

/** The package size limit when the upload passes none (epic decision 6). */
export const DEFAULT_MAX_PACKAGE_BYTES = 100 * MIB;

export const UNCOMPRESSED_TO_PACKAGE_FACTOR = 4;
export const MAX_ENTRY_COUNT = 10_000;
export const MAX_ENTRY_BYTES = 64 * MIB;
export const MAX_JSON_ENTRY_BYTES = 8 * MIB;
export const MAX_COMPRESSION_RATIO = 100;
export const RATIO_CHECK_MIN_BYTES = 64 * 1024;

/** The longest entry path accepted; the layout's are under 100 bytes. */
export const MAX_ENTRY_PATH_BYTES = 255;

/**
 * The limits for one read.
 * @param {Object} [options]
 * @param {number} [options.maxPackageBytes] - The package size limit, the
 *     upload's (#1461).
 * @param {Object} [options.overrides] - Replacements for any of the returned
 *     limits, for tests.
 * @returns {{
 *   maxPackageBytes: number,
 *   maxUncompressedBytes: number,
 *   maxEntryCount: number,
 *   maxEntryBytes: number,
 *   maxJsonEntryBytes: number,
 *   maxCompressionRatio: number,
 *   ratioCheckMinBytes: number,
 * }}
 */
export function resolvePackageLimits({
    maxPackageBytes = DEFAULT_MAX_PACKAGE_BYTES,
    overrides = {},
} = {}) {
    if (!Number.isSafeInteger(maxPackageBytes) || maxPackageBytes <= 0) {
        throw new TypeError("maxPackageBytes must be a positive integer.");
    }
    const limits = {
        maxPackageBytes,
        maxUncompressedBytes: maxPackageBytes * UNCOMPRESSED_TO_PACKAGE_FACTOR,
        maxEntryCount:        MAX_ENTRY_COUNT,
        maxEntryBytes:        MAX_ENTRY_BYTES,
        maxJsonEntryBytes:    MAX_JSON_ENTRY_BYTES,
        maxCompressionRatio:  MAX_COMPRESSION_RATIO,
        ratioCheckMinBytes:   RATIO_CHECK_MIN_BYTES,
        ...overrides,
    };
    for (const [name, value] of Object.entries(limits)) {
        if (!Number.isSafeInteger(value) || value < 0) {
            throw new TypeError(`The package limit ${name} must be a non-negative integer.`);
        }
    }
    return Object.freeze(limits);
}
