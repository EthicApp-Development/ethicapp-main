// "Import my data" on the teacher's profile page (#1466, epic #1460): what
// the section shows for the teacher's latest takeout import, as `GET
// /takeout/imports/latest` returns it, and for a refused upload
// (backend/controllers/takeout-imports.js).
//
// An import is `uploaded` until the processor takes it, `processing` while
// it runs through its stages, then `completed` with a summary
// (`takeout-import-summary/v1`) or `failed` with an upper-case `errorCode`.
//
// The codes below are the closed lists of
// backend/services/takeout-import/import-codes.js, copied because the page
// does not bundle backend modules. A test compares them with the backend's
// and checks that both locales translate each one. A code the page does not
// know reads as an unexpected error, an unknown outcome or another reason.

import { designsLibraryUrl } from "@ethicapp/teacher-helpers/react-route-redirects.js";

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

export const TAKEOUT_IMPORT_STATE = Object.freeze({
    NONE:        "none",
    IN_PROGRESS: "in_progress",
    COMPLETED:   "completed",
    FAILED:      "failed",
});

export const TAKEOUT_IMPORT_UNKNOWN_ERROR_KEY = "takeout_import_error_unknown";
export const TAKEOUT_IMPORT_UPLOAD_ERROR_KEY = "takeout_import_upload_error";
export const TAKEOUT_IMPORT_NETWORK_ERROR_KEY = "takeout_import_upload_network_error";
// A 413 without a code: an edge or proxy in front of the route refused the
// body, under a limit of its own that the page does not know.
export const TAKEOUT_IMPORT_REFUSED_TOO_LARGE_KEY = "takeout_import_upload_refused_too_large";

const ERROR_CODES = new Set(TAKEOUT_IMPORT_ERROR_CODES);
const OUTCOME_CODES = new Set(TAKEOUT_IMPORT_OUTCOME_CODES);
const REASON_CODES = new Set(TAKEOUT_IMPORT_REASON_CODES);
const IN_PROGRESS_STATUSES = new Set(["uploaded", "processing"]);
// Refusals that the same file would get again.
const FILE_REFUSALS = new Set(["IMPERSONATION_NOT_ALLOWED", "INVALID_FILE_TYPE",
    "PACKAGE_TOO_LARGE"]);

// Imported items exist in the teacher's account under a new or the same
// UUID. The cases and designs pages are reached by numeric id only, and the
// summary carries UUIDs, so an item links to its page, not to itself: to
// the Archived tab when the item is archived (an import keeps the package's
// `archived`), which the summary does not say. The section looks it up in
// the teacher's archived cases and designs; until it knows, no link.
const LINKED_OUTCOMES = new Set(["imported", "imported-as-copy"]);
const ITEM_PAGES = Object.freeze({
    cases:   { active: "#!/cases", archived: "#!/cases?tab=archived" },
    // The React designs library (#1561).
    designs: { active: designsLibraryUrl(), archived: designsLibraryUrl({ tab: "archived" }) },
});

const SUMMARY_KINDS = Object.freeze(["cases", "designs", "activities"]);

function kebabToSnake(code) {
    return code.replaceAll("-", "_");
}

/**
 * The section's state for an import.
 * @param {object|null} item - `import` of GET /takeout/imports/latest.
 * @returns {string} One of TAKEOUT_IMPORT_STATE.
 */
export function takeoutImportState(item) {
    if (!item || typeof item !== "object") {
        return TAKEOUT_IMPORT_STATE.NONE;
    }
    if (IN_PROGRESS_STATUSES.has(item.status)) {
        return TAKEOUT_IMPORT_STATE.IN_PROGRESS;
    }
    if (item.status === "completed") {
        return TAKEOUT_IMPORT_STATE.COMPLETED;
    }
    if (item.status === "failed") {
        return TAKEOUT_IMPORT_STATE.FAILED;
    }
    // A status this page does not know yet: the teacher can upload again.
    return TAKEOUT_IMPORT_STATE.NONE;
}

/**
 * The translation key of a route refusal or a failed import's code.
 * @param {unknown} code
 */
export function takeoutImportErrorKey(code) {
    return typeof code === "string" && ERROR_CODES.has(code)
        ? `takeout_import_error_${code.toLowerCase()}`
        : TAKEOUT_IMPORT_UNKNOWN_ERROR_KEY;
}

/**
 * The translation key of an item's outcome.
 * @param {unknown} outcome
 */
export function takeoutImportOutcomeKey(outcome) {
    return typeof outcome === "string" && OUTCOME_CODES.has(outcome)
        ? `takeout_import_outcome_${kebabToSnake(outcome)}`
        : "takeout_import_outcome_unknown";
}

/**
 * The translation key of an outcome's total, which reads with a count after
 * it ("Imported as copies: 4", "Importados como copia: 4").
 * @param {unknown} outcome
 */
export function takeoutImportTotalKey(outcome) {
    return typeof outcome === "string" && OUTCOME_CODES.has(outcome)
        ? `takeout_import_total_${kebabToSnake(outcome)}`
        : "takeout_import_outcome_unknown";
}

/**
 * The translation key of an item's reason or a dropped tag's reason.
 * @param {unknown} reason
 */
export function takeoutImportReasonKey(reason) {
    return typeof reason === "string" && REASON_CODES.has(reason)
        ? `takeout_import_reason_${kebabToSnake(reason)}`
        : "takeout_import_reason_unknown";
}

/**
 * The translation key of an import's stage; an import not yet taken by the
 * processor has none.
 * @param {unknown} stage
 */
export function takeoutImportStageKey(stage) {
    return TAKEOUT_IMPORT_STAGES.includes(stage)
        ? `takeout_import_stage_${stage}`
        : "takeout_import_stage_waiting";
}

function countOf(value) {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
}

/**
 * The processing progress: items done out of the total, and the percentage
 * for the bar, null while the total is not known yet.
 * @param {object|null} item
 * @returns {{ processed: number, total: number|null, percent: number|null }}
 */
export function takeoutImportProgress(item) {
    const processed = countOf(item?.processedItems) ?? 0;
    const total = item?.totalItems === null || item?.totalItems === undefined
        ? null
        : countOf(item.totalItems);
    if (total === null || total === 0) {
        return { processed, total, percent: null };
    }
    const percent = Math.round(Math.min(processed, total) / total * 100);
    return { processed, total, percent };
}

/**
 * The upload's percentage from a progress event, null when the browser does
 * not know the total.
 * @param {{ loaded?: number, total?: number, lengthComputable?: boolean }} event
 * @returns {number|null}
 */
export function uploadPercent(event) {
    const loaded = Number(event?.loaded);
    const total = Number(event?.total);
    if (event?.lengthComputable === false || !Number.isFinite(loaded)
        || !Number.isFinite(total) || total <= 0) {
        return null;
    }
    return Math.round(Math.min(Math.max(loaded, 0), total) / total * 100);
}

/**
 * Why a chosen file cannot be uploaded, before sending it: not a `.zip`, or
 * larger than the package size limit. Null when it can be sent.
 * @param {{ name?: string, size?: number }|null} file
 * @param {number|null} maxBytes - `maxBytes` of GET /takeout/imports/latest.
 * @returns {"not_zip"|"too_large"|null}
 */
export function takeoutImportFileProblem(file, maxBytes) {
    if (!file) {
        return null;
    }
    if (!/\.zip$/iu.test(String(file.name ?? ""))) {
        return "not_zip";
    }
    if (typeof maxBytes === "number" && Number.isFinite(maxBytes)
        && Number(file.size) > maxBytes) {
        return "too_large";
    }
    return null;
}

/**
 * What to tell the teacher about a refused or failed upload, from the $http
 * rejection. An expired session is handled by the session expiry
 * interceptor before this is asked.
 *
 * - A 413 with PACKAGE_TOO_LARGE is a package over `maxBytes`, which the
 *   body carries (the route, and the NGINX edge since #1482). A 413
 *   without a code comes from an edge or proxy with a limit of its own: the
 *   message names no number, since the page's limit is not the one that
 *   refused it.
 * - A status of -1 or 0 is a request that never got an answer: the
 *   connection failed, or the edge cut a body over its limit and the
 *   browser reported it as a network error part way through the upload.
 * - IMPORT_IN_PROGRESS carries the running import, which the section shows.
 *
 * `expected` is false for the failures worth a console error: no answer,
 * or an answer the page does not know. `clearFile` is true when sending the
 * same file again would be refused again.
 *
 * @param {{ status?: number, data?: unknown }} rejection
 * @param {number|null} maxBytes - The limit the section already knows.
 * @returns {{ key: string, code: string|null, maxBytes: number|null,
 *   import: object|null, type: "danger"|"warning", expected: boolean,
 *   clearFile: boolean }}
 */
export function takeoutImportUploadFailure(rejection, maxBytes = null) {
    const status = Number(rejection?.status);
    const data = rejection?.data && typeof rejection.data === "object" ? rejection.data : {};
    const code = typeof data.code === "string" ? data.code : null;
    const limit = typeof data.maxBytes === "number" ? data.maxBytes : maxBytes;
    const failure = {
        key:       TAKEOUT_IMPORT_UPLOAD_ERROR_KEY,
        code,
        maxBytes:  limit,
        import:    null,
        type:      "danger",
        expected:  true,
        clearFile: false,
    };

    if (status === 413) {
        return code === "PACKAGE_TOO_LARGE"
            ? { ...failure, key: takeoutImportErrorKey(code), clearFile: true }
            : { ...failure, key: TAKEOUT_IMPORT_REFUSED_TOO_LARGE_KEY, clearFile: true };
    }
    if (status === -1 || status === 0) {
        return { ...failure, key: TAKEOUT_IMPORT_NETWORK_ERROR_KEY, expected: false };
    }
    if (code === "IMPORT_IN_PROGRESS") {
        return {
            ...failure,
            key:       takeoutImportErrorKey(code),
            type:      "warning",
            import:    data.import && typeof data.import === "object" ? data.import : null,
            clearFile: true,
        };
    }
    if (code !== null && ERROR_CODES.has(code)) {
        return {
            ...failure,
            key:       takeoutImportErrorKey(code),
            type:      code === "IMPERSONATION_NOT_ALLOWED" ? "warning" : "danger",
            clearFile: FILE_REFUSALS.has(code),
        };
    }
    return { ...failure, expected: false };
}

function textOf(value) {
    return typeof value === "string" ? value : "";
}

function listOf(value) {
    return Array.isArray(value) ? value : [];
}

function droppedTagRows(tags) {
    return listOf(tags).map(tag => ({
        code: [tag?.taxonomyCode, tag?.categoryCode, tag?.tagCode]
            .map(textOf).filter(Boolean).join(" / "),
        reasonKey: takeoutImportReasonKey(tag?.reason),
    }));
}

// The page an item links to: its tab of the cases or designs page, once the
// section knows the teacher's archived UUIDs of that kind; null before, and
// for items that were not imported.
function itemLink(kind, outcome, uuid, archivedUuids) {
    if (!LINKED_OUTCOMES.has(outcome) || !uuid || !(archivedUuids instanceof Set)) {
        return null;
    }
    return archivedUuids.has(uuid) ? ITEM_PAGES[kind].archived : ITEM_PAGES[kind].active;
}

function itemRow(entry, kind, archivedUuids) {
    const outcome = textOf(entry?.outcome);
    return {
        title:      textOf(entry?.title),
        outcome,
        outcomeKey: takeoutImportOutcomeKey(outcome),
        failed:     outcome === "failed",
        reasons:    listOf(entry?.reasons).map(code => ({
            code: textOf(code),
            key:  takeoutImportReasonKey(code),
        })),
        droppedTags: droppedTagRows(entry?.droppedTags),
        link:        itemLink(kind, outcome, textOf(entry?.uuid), archivedUuids),
    };
}

// The findings of a design (upgrade warnings, completeness errors, document
// errors) are details of its reasons: their kebab-case codes and JSON
// Pointers are the editor's, not translated here. The row counts them and
// lists each code once.
function designRow(entry, archivedUuids) {
    const findings = [
        ...listOf(entry?.upgradeWarnings),
        ...listOf(entry?.completenessErrors),
        ...listOf(entry?.documentErrors),
    ];
    return {
        ...itemRow(entry, "designs", archivedUuids),
        missingCaseTitle: entry?.missingCase ? textOf(entry.missingCase.title) : null,
        findingsCount:    findings.length,
        findingCodes:     [...new Set(findings.map(finding => textOf(finding?.code))
            .filter(Boolean))],
        unregisteredServiceIds: listOf(entry?.unregisteredServiceIds).map(textOf).filter(Boolean),
    };
}

function totalsOf(outcomeCounts) {
    return SUMMARY_KINDS.map(kind => {
        const counts = outcomeCounts?.[kind] && typeof outcomeCounts[kind] === "object"
            ? outcomeCounts[kind]
            : {};
        return {
            kind,
            labelKey: `takeout_import_kind_${kind}`,
            counts:   Object.entries(counts)
                .map(([outcome, count]) => ({
                    outcome,
                    key:   takeoutImportTotalKey(outcome),
                    count: countOf(count) ?? 0,
                }))
                .filter(entry => entry.count > 0),
        };
    });
}

/**
 * The kinds of item the summary would link, so that the section looks up
 * the teacher's archived ones: `{ cases, designs }`, each true when at least
 * one item of that kind was imported.
 * @param {object|null} summary
 */
export function takeoutImportLinkedKinds(summary) {
    const linked = list => listOf(list).some(entry =>
        LINKED_OUTCOMES.has(entry?.outcome) && Boolean(textOf(entry?.uuid)));
    return { cases: linked(summary?.cases), designs: linked(summary?.designs) };
}

/**
 * What the section shows of a completed import's summary: the totals per
 * outcome for cases, designs and activities, then each case and design with
 * its outcome, reasons and details.
 * @param {object|null} summary - `summary` of a completed import.
 * @param {{ cases?: Set<string>|null, designs?: Set<string>|null }} [archived]
 *     The UUIDs of the teacher's archived cases and designs, null while not
 *     known: imported items link to their page only once it is known.
 * @returns {object|null}
 */
export function takeoutImportSummaryView(summary, archived = {}) {
    if (!summary || typeof summary !== "object") {
        return null;
    }
    const totals = totalsOf(summary.outcomeCounts);
    const activities = totals.find(total => total.kind === "activities")
        .counts.reduce((sum, entry) => sum + entry.count, 0);
    const cases = listOf(summary.cases)
        .map(entry => itemRow(entry, "cases", archived.cases ?? null));
    const designs = listOf(summary.designs)
        .map(entry => designRow(entry, archived.designs ?? null));
    return {
        totals,
        cases,
        designs,
        activities,
        empty: cases.length === 0 && designs.length === 0,
    };
}
