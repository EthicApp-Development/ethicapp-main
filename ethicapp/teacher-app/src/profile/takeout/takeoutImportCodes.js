// The closed lists of codes a takeout import (#1466, epic #1460) can show
// the teacher, copied from backend/services/takeout-import/import-codes.js
// and import-store.js because the page does not bundle backend modules. The
// backend's suite compares them with its own
// (backend/services/takeout-import/__tests__/import-codes.node-test.mjs),
// which is why this module imports nothing: Node loads it there as it is.

// Every refusal of the import routes and every `errorCode` of a failed
// import (IMPORT_ERROR_CODES).
export const TAKEOUT_IMPORT_ERROR_CODES = Object.freeze([
    "NOT_AUTHENTICATED",
    "FORBIDDEN",
    "IMPERSONATION_NOT_ALLOWED",
    "PACKAGE_REQUIRED",
    "INVALID_FILE_TYPE",
    "UNEXPECTED_FILE_FIELD",
    "INVALID_UPLOAD",
    "PACKAGE_TOO_LARGE",
    "IMPORT_IN_PROGRESS",
    "INTERNAL_ERROR",
    "INVALID_REQUEST",
    "IMPORT_TIMED_OUT",
    "PACKAGE_MISSING",
    "STORAGE_ERROR",
    "IMPORT_FAILED",
    "TEACHER_ACCOUNT_UNAVAILABLE",
    "IMPORT_CANCELLED",
    "PACKAGE_NOT_READABLE",
    "INVALID_ZIP",
    "TOO_MANY_ENTRIES",
    "ENTRY_TOO_LARGE",
    "UNCOMPRESSED_SIZE_TOO_LARGE",
    "COMPRESSION_RATIO_TOO_HIGH",
    "INVALID_ENTRY_PATH",
    "DUPLICATE_ENTRY",
    "MANIFEST_MISSING",
    "INVALID_MANIFEST",
    "UNSUPPORTED_FORMAT",
    "ENTRY_NOT_IN_MANIFEST",
    "ENTRY_MISSING_FROM_PACKAGE",
    "ENTRY_SIZE_MISMATCH",
    "ENTRY_CHECKSUM_MISMATCH",
    "INFLATED_SIZE_MISMATCH",
    "CORRUPT_ENTRY",
    "INVALID_JSON",
    "INVALID_CASE_ENVELOPE",
    "INVALID_DESIGN_ENVELOPE",
    "INVALID_DESIGN_DOCUMENT",
    "INCONSISTENT_PACKAGE",
]);

// Every outcome of a case, a design or the package's activities
// (ITEM_OUTCOME_CODES).
export const TAKEOUT_IMPORT_OUTCOME_CODES = Object.freeze([
    "imported",
    "imported-as-copy",
    "already-present",
    "failed",
    "left-out",
    "not-imported",
]);

// Every reason of a case or a design, and of a dropped tag
// (ITEM_REASON_CODES).
export const TAKEOUT_IMPORT_REASON_CODES = Object.freeze([
    "pdf-missing",
    "tags-dropped",
    "language-unknown",
    "source-license-unknown",
    "license-unknown",
    "uuid-conflict",
    "pdf-write-failed",
    "write-failed",
    "case-missing",
    "upgrade-warnings",
    "incomplete",
    "services-unregistered",
    "upgrade-failed",
    "document-invalid",
    "not-exported",
    "tag-unknown",
    "tag-not-usable",
]);

// The stages of an import, in the order they run (TAKEOUT_IMPORT_STAGES).
export const TAKEOUT_IMPORT_STAGES = Object.freeze(["validating", "cases", "designs", "finishing"]);
