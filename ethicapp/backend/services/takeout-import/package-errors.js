/**
 * The failures of the takeout package reader (#1462, epic #1460, decision 2).
 *
 * Every failure is one stable upper-case code, which the import processor
 * stores and the UI translates, and, when it helps the teacher find the
 * problem, the path of the zip entry it concerns. Neither the code nor the
 * message quotes a document: the message is fixed per code and only adds the
 * entry path, and `details` hold validation locations and rule names, never
 * values.
 */

export const PACKAGE_READ_ERROR_CODES = Object.freeze({
    // The uploaded file cannot be opened or read.
    PACKAGE_NOT_READABLE:        "PACKAGE_NOT_READABLE",
    // The file is larger than the package size limit.
    PACKAGE_TOO_LARGE:           "PACKAGE_TOO_LARGE",
    // The file is not a zip archive the reader supports: no end of central
    // directory, a malformed or truncated record, encryption, Zip64, several
    // disks, a compression method other than stored or deflated, or entries
    // that overlap.
    INVALID_ZIP:                 "INVALID_ZIP",
    // The zip holds more entries than the reader accepts.
    TOO_MANY_ENTRIES:            "TOO_MANY_ENTRIES",
    // An entry is larger, uncompressed, than the per-entry limit.
    ENTRY_TOO_LARGE:             "ENTRY_TOO_LARGE",
    // The entries add up to more uncompressed bytes than the reader accepts.
    UNCOMPRESSED_SIZE_TOO_LARGE: "UNCOMPRESSED_SIZE_TOO_LARGE",
    // An entry inflates to too many times its compressed size.
    COMPRESSION_RATIO_TOO_HIGH:  "COMPRESSION_RATIO_TOO_HIGH",
    // An entry's path is unsafe (absolute, `..`, a backslash, a directory) or
    // is not one of the package layout's paths.
    INVALID_ENTRY_PATH:          "INVALID_ENTRY_PATH",
    // Two zip entries, or two manifest entries, have the same path.
    DUPLICATE_ENTRY:             "DUPLICATE_ENTRY",
    // The zip has no manifest.json.
    MANIFEST_MISSING:            "MANIFEST_MISSING",
    // manifest.json is not JSON or does not validate against its schema.
    INVALID_MANIFEST:            "INVALID_MANIFEST",
    // manifest.json names a format other than ethicapp-takeout/v1 or v2.
    UNSUPPORTED_FORMAT:          "UNSUPPORTED_FORMAT",
    // A zip entry is not listed in the manifest.
    ENTRY_NOT_IN_MANIFEST:       "ENTRY_NOT_IN_MANIFEST",
    // A manifest entry is not in the zip.
    ENTRY_MISSING_FROM_PACKAGE:  "ENTRY_MISSING_FROM_PACKAGE",
    // An entry's size is not the manifest's `byteCount`.
    ENTRY_SIZE_MISMATCH:         "ENTRY_SIZE_MISMATCH",
    // An entry's SHA-256 is not the manifest's `sha256`.
    ENTRY_CHECKSUM_MISMATCH:     "ENTRY_CHECKSUM_MISMATCH",
    // An entry inflates to more, or fewer, bytes than the zip declares.
    INFLATED_SIZE_MISMATCH:      "INFLATED_SIZE_MISMATCH",
    // An entry's compressed data is damaged: it does not inflate, or its
    // CRC-32 is not the zip's.
    CORRUPT_ENTRY:               "CORRUPT_ENTRY",
    // A JSON entry the import reads is not JSON in UTF-8.
    INVALID_JSON:                "INVALID_JSON",
    // A case envelope does not validate against its schema.
    INVALID_CASE_ENVELOPE:       "INVALID_CASE_ENVELOPE",
    // A design envelope does not validate against its format's schema.
    INVALID_DESIGN_ENVELOPE:     "INVALID_DESIGN_ENVELOPE",
    // A design document of a v2 package does not validate against the design
    // v2 schema.
    INVALID_DESIGN_DOCUMENT:     "INVALID_DESIGN_DOCUMENT",
    // The documents disagree with each other or with the zip: an envelope
    // whose UUID is not its directory's, a file without its envelope, a
    // design without its manifest result, a path an envelope names that is
    // not an entry.
    INCONSISTENT_PACKAGE:        "INCONSISTENT_PACKAGE",
});

const MESSAGES = Object.freeze({
    PACKAGE_NOT_READABLE:        "The package file cannot be read.",
    PACKAGE_TOO_LARGE:           "The package is larger than the size limit.",
    INVALID_ZIP:                 "The package is not a supported zip archive.",
    TOO_MANY_ENTRIES:            "The package has too many entries.",
    ENTRY_TOO_LARGE:             "A package entry is larger than the entry size limit.",
    UNCOMPRESSED_SIZE_TOO_LARGE: "The package is larger, uncompressed, than the limit.",
    COMPRESSION_RATIO_TOO_HIGH:  "A package entry is compressed too much.",
    INVALID_ENTRY_PATH:          "A package entry has a path the package layout does not allow.",
    DUPLICATE_ENTRY:             "Two package entries have the same path.",
    MANIFEST_MISSING:            "The package has no manifest.json.",
    INVALID_MANIFEST:            "The package's manifest.json is not valid.",
    UNSUPPORTED_FORMAT:          "The package's format is not supported.",
    ENTRY_NOT_IN_MANIFEST:       "A package entry is not listed in the manifest.",
    ENTRY_MISSING_FROM_PACKAGE:  "An entry the manifest lists is not in the package.",
    ENTRY_SIZE_MISMATCH:         "A package entry's size is not the one the manifest records.",
    ENTRY_CHECKSUM_MISMATCH:     "A package entry's SHA-256 is not the one the manifest records.",
    INFLATED_SIZE_MISMATCH:      "A package entry's size is not the one the zip declares.",
    CORRUPT_ENTRY:               "A package entry is damaged.",
    INVALID_JSON:                "A package entry is not valid JSON.",
    INVALID_CASE_ENVELOPE:       "A case envelope is not valid.",
    INVALID_DESIGN_ENVELOPE:     "A design envelope is not valid.",
    INVALID_DESIGN_DOCUMENT:     "A design document is not valid.",
    INCONSISTENT_PACKAGE:        "The package's documents do not match each other.",
});

const PRINTABLE_PATH = /^[\x20-\x7e]{1,255}$/u;

/**
 * The entry path an error may carry: a zip entry name as read, kept only
 * when it is printable ASCII of at most 255 characters, which every path of
 * the package layout is. Anything else is reported without a path.
 * @param {unknown} entryPath
 * @returns {string|null}
 */
export function reportableEntryPath(entryPath) {
    return typeof entryPath === "string" && PRINTABLE_PATH.test(entryPath) ? entryPath : null;
}

export class PackageReadError extends Error {
    /**
     * @param {string} code - One of PACKAGE_READ_ERROR_CODES.
     * @param {Object} [options]
     * @param {string|null} [options.entryPath] - The zip entry concerned.
     * @param {Array<object>} [options.details] - Where a validation failed
     *     (locations and rule names, no values), for logs.
     * @param {unknown} [options.cause]
     */
    constructor(code, { entryPath = null, details = [], cause } = {}) {
        if (!Object.hasOwn(MESSAGES, code)) {
            throw new TypeError(`Unknown package read error code ${code}.`);
        }
        const reportedPath = reportableEntryPath(entryPath);
        super(reportedPath ? `${MESSAGES[code]} (${reportedPath})` : MESSAGES[code],
            cause === undefined ? undefined : { cause });
        this.name = "PackageReadError";
        this.code = code;
        this.entryPath = reportedPath;
        this.details = details;
    }

    /** What the import processor stores of the failure. */
    toRecord() {
        return { code: this.code, entryPath: this.entryPath };
    }
}

/** Whether `error` is a failure of the package reader. */
export function isPackageReadError(error) {
    return error instanceof PackageReadError;
}
