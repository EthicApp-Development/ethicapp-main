import fs from "fs";

/**
 * PLACEHOLDER, replaced by the real package assembly in sub-issue #1302 of
 * epic #1296. Do not release it: the epic branch reaches `main` only after
 * #1302 is merged.
 *
 * It writes an empty but valid zip archive (only the end of central
 * directory record), so that the request lifecycle, the status API, the
 * retention of packages and the profile page (#1303) can be built and tried
 * end to end before the package has any content.
 *
 * A package builder receives the request and the path to write to, and
 * resolves when the file is complete. It may throw an error with an
 * upper-case `code` (for example PACKAGE_BUILD_FAILED), which the request
 * records as its error_code.
 */

// End of central directory record of an archive without entries:
// signature 0x06054b50 followed by 18 zero bytes.
export const EMPTY_ZIP = Buffer.from([
    0x50, 0x4b, 0x05, 0x06,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

/**
 * @param {Object} job
 * @param {Object} job.request - The claimed takeout request.
 * @param {string} job.outputPath - Absolute path of the file to write.
 * @param {Object} [fileSystem] - fs.promises, or a fake.
 */
export async function buildPlaceholderPackage({ outputPath }, fileSystem = fs.promises) {
    await fileSystem.writeFile(outputPath, EMPTY_ZIP);
}
