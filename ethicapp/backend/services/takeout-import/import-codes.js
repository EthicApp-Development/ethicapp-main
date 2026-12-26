import {
    ACTIVITY_IMPORT_OUTCOMES,
    CASE_IMPORT_OUTCOMES,
    CASE_IMPORT_REASONS,
    DESIGN_IMPORT_OUTCOMES,
    DESIGN_IMPORT_REASONS,
    DROPPED_TAG_REASONS,
} from "./import-summary.js";
import { PACKAGE_READ_ERROR_CODES } from "./package-errors.js";

/**
 * The closed lists of codes a takeout import (epic #1460) can show the
 * teacher (#1465), for the UI to translate (#1466): one translation key per
 * code. A code that is not listed here is never stored or answered:
 * `importFailureCode` turns it into IMPORT_FAILED before it is stored, and
 * `__tests__/import-codes.node-test.mjs` scans the takeout import modules,
 * the upload middleware and the import routes for upper-case string
 * literals that are not listed.
 *
 * - IMPORT_ROUTE_ERROR_CODES: the refusals of the import routes and the
 *   upload middleware (`{ error, code }`, with the HTTP status below);
 * - IMPORT_FAILURE_CODES: the `errorCode` of a failed import, which the
 *   processor stores: its own codes, the pipeline's codes and the package
 *   reader's codes (PACKAGE_READ_ERROR_CODES, package-errors.js);
 * - ITEM_OUTCOME_CODES and ITEM_REASON_CODES: the outcome and reasons of
 *   each case and design in the summary, plus the outcome of the package's
 *   activities, which are never imported, and the reasons of dropped tags.
 *   import-summary.js defines and documents each of them.
 *
 * canonical-schemas/takeout/README.md ("Import codes") documents them.
 */

// The refusals of POST /takeout/imports and GET /takeout/imports/latest
// (controllers/takeout-imports.js) and of the upload middleware
// (middleware/takeout-import-upload.js), each with its HTTP status.
export const IMPORT_ROUTE_ERROR_CODES = Object.freeze({
    // 401: no session.
    NOT_AUTHENTICATED:         "NOT_AUTHENTICATED",
    // 403: the session is not a teacher's.
    FORBIDDEN:                 "FORBIDDEN",
    // 403: an administrator impersonating a teacher; nothing is stored.
    IMPERSONATION_NOT_ALLOWED: "IMPERSONATION_NOT_ALLOWED",
    // 400: the request carries no file.
    PACKAGE_REQUIRED:          "PACKAGE_REQUIRED",
    // 400: the file is not named `.zip`, or its type is not a zip's.
    INVALID_FILE_TYPE:         "INVALID_FILE_TYPE",
    // 400: another file field, or a second file.
    UNEXPECTED_FILE_FIELD:     "UNEXPECTED_FILE_FIELD",
    // 400: a malformed multipart body, or too many fields.
    INVALID_UPLOAD:            "INVALID_UPLOAD",
    // 413: the file is over the size limit; the body carries `maxBytes`.
    PACKAGE_TOO_LARGE:         "PACKAGE_TOO_LARGE",
    // 409: the teacher has an import in progress; the body carries it as
    // `import`. The upload is deleted.
    IMPORT_IN_PROGRESS:        "IMPORT_IN_PROGRESS",
    // 500: the server could not store or read the import.
    INTERNAL_ERROR:            "INTERNAL_ERROR",
});

// The codes the import processor (import-processor.js) records itself.
export const IMPORT_PROCESSOR_ERROR_CODES = Object.freeze({
    // The import's id or owner cannot name a package path.
    INVALID_REQUEST:  "INVALID_REQUEST",
    // The import was still in progress 24 hours after its upload.
    IMPORT_TIMED_OUT: "IMPORT_TIMED_OUT",
    // The uploaded package is no longer on disk.
    PACKAGE_MISSING:  "PACKAGE_MISSING",
    // The server could not read or write a file, or another system call
    // failed. The system's own code (ENOSPC, EACCES...) goes to the log only.
    STORAGE_ERROR:    "STORAGE_ERROR",
    // Any other failure, including an error whose code is not listed here.
    // Its own code, if any, goes to the log only.
    IMPORT_FAILED:    "IMPORT_FAILED",
});

// The codes that stop the pipeline (import-pipeline.js) and its case and
// design importers. A failure of one item does not stop the import: it is
// in the summary.
export const IMPORT_PIPELINE_ERROR_CODES = Object.freeze({
    // The teacher's account was deleted or anonymized during the import.
    TEACHER_ACCOUNT_UNAVAILABLE: "TEACHER_ACCOUNT_UNAVAILABLE",
    // The import was deleted while it ran (forgetting the account deletes
    // it), or was no longer being processed when a progress report or an
    // item's checkpoint was written.
    IMPORT_CANCELLED:            "IMPORT_CANCELLED",
});

// Every `errorCode` a failed import can have. PACKAGE_TOO_LARGE is also a
// route code: the reader checks the size again.
export const IMPORT_FAILURE_CODES = Object.freeze([...new Set([
    ...Object.values(IMPORT_PROCESSOR_ERROR_CODES),
    ...Object.values(IMPORT_PIPELINE_ERROR_CODES),
    ...Object.values(PACKAGE_READ_ERROR_CODES),
])]);

// Every code the import can show the teacher.
export const IMPORT_ERROR_CODES = Object.freeze([...new Set([
    ...Object.values(IMPORT_ROUTE_ERROR_CODES),
    ...IMPORT_FAILURE_CODES,
])]);

const FAILURE_CODE_SET = new Set(IMPORT_FAILURE_CODES);

/**
 * The code a failed import is stored with: `code` when it is in
 * IMPORT_FAILURE_CODES, IMPORT_FAILED otherwise.
 * @param {unknown} code
 * @returns {string}
 */
export function importFailureCode(code) {
    return typeof code === "string" && FAILURE_CODE_SET.has(code)
        ? code
        : IMPORT_PROCESSOR_ERROR_CODES.IMPORT_FAILED;
}

// Every outcome a summary can report, for cases, designs and activities.
export const ITEM_OUTCOME_CODES = Object.freeze([...new Set([
    ...Object.values(CASE_IMPORT_OUTCOMES),
    ...Object.values(DESIGN_IMPORT_OUTCOMES),
    ...Object.values(ACTIVITY_IMPORT_OUTCOMES),
])]);

// Every reason a summary can give for a case or a design, and every reason
// a dropped tag can have.
export const ITEM_REASON_CODES = Object.freeze([...new Set([
    ...Object.values(CASE_IMPORT_REASONS),
    ...Object.values(DESIGN_IMPORT_REASONS),
    ...Object.values(DROPPED_TAG_REASONS),
])]);
