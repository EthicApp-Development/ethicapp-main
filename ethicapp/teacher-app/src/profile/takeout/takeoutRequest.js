// "Download my data" on the teacher's profile page (#1303, epic #1296): what
// the section shows for the teacher's latest takeout request, as `GET
// /takeout` returns it (backend/controllers/takeout.js).
//
// A request is `requested` or `processing` while the package is built,
// `ready` while it can be downloaded, `failed` with an upper-case
// `errorCode`, or `expired` once its download period ended or a newer
// request replaced it. The API already reads a ready package past its
// expiry as expired; the page does too, so a package that expires while the
// page is open stops offering its download.

// How often the section asks for the status while a package is built. The
// processor looks for due requests every 15 s.
export const TAKEOUT_POLL_INTERVAL_MS = 10 * 1000;

export const TAKEOUT_STATE = Object.freeze({
    NONE:        "none",
    IN_PROGRESS: "in_progress",
    READY:       "ready",
    FAILED:      "failed",
    EXPIRED:     "expired",
});

const IN_PROGRESS_STATUSES = new Set(["requested", "processing"]);

/**
 * The section's state for a request.
 * @param {object|null} request - `request` of GET /takeout.
 * @param {number} [nowMs]
 * @returns {string} One of TAKEOUT_STATE.
 */
export function takeoutState(request, nowMs = Date.now()) {
    if (!request || typeof request !== "object") {
        return TAKEOUT_STATE.NONE;
    }
    if (IN_PROGRESS_STATUSES.has(request.status)) {
        return TAKEOUT_STATE.IN_PROGRESS;
    }
    if (request.status === "ready") {
        const expiresAt = Date.parse(request.expiresAt);
        return Number.isFinite(expiresAt) && expiresAt <= nowMs
            ? TAKEOUT_STATE.EXPIRED
            : TAKEOUT_STATE.READY;
    }
    if (request.status === "failed") {
        return TAKEOUT_STATE.FAILED;
    }
    // "expired", and any status this page does not know yet: the teacher
    // can ask for a new package.
    return TAKEOUT_STATE.EXPIRED;
}

/**
 * The translation key that explains why a package could not be built.
 * Storage errors are recorded as FS_<code> (services/takeout/takeout-processor.js).
 * @param {string|null} errorCode
 */
export function takeoutErrorKey(errorCode) {
    if (errorCode === "PACKAGE_BUILD_FAILED") {
        return "takeout_error_build_failed";
    }
    if (errorCode === "REQUEST_TIMED_OUT") {
        return "takeout_error_timed_out";
    }
    if (typeof errorCode === "string" && errorCode.startsWith("FS_")) {
        return "takeout_error_storage";
    }
    return "takeout_error_unknown";
}

/**
 * Where a ready package is downloaded from (#1302).
 * @param {string|number} id
 */
export function takeoutDownloadUrl(id) {
    return `/takeout/${encodeURIComponent(id)}/download`;
}

function localeOf(uiLanguage) {
    return String(uiLanguage || "en_US").replace("_", "-");
}

/**
 * A date and time in the UI language: "26 de diciembre de 2026, 10:00" or
 * "December 26, 2026 at 10:00 AM". Empty for a missing or invalid date.
 * @param {string|null} value - An ISO date.
 * @param {string} [uiLanguage] - "es_CL" or "en_US".
 */
export function formatTakeoutDate(value, uiLanguage) {
    const time = Date.parse(value);
    if (Number.isNaN(time)) {
        return "";
    }
    const options = { dateStyle: "long", timeStyle: "short" };
    try {
        return new Intl.DateTimeFormat(localeOf(uiLanguage), options).format(time);
    } catch {
        return new Intl.DateTimeFormat("en-US", options).format(time);
    }
}

const SIZE_UNITS = Object.freeze([
    { unit: "gigabyte", bytes: 1e9 },
    { unit: "megabyte", bytes: 1e6 },
    { unit: "kilobyte", bytes: 1e3 },
    { unit: "byte", bytes: 1 },
]);

/**
 * A package size in the UI language: "12.3 MB" or "12,3 MB", "22 bytes"
 * below a kilobyte. Empty when
 * the size is unknown.
 * @param {number|null} sizeBytes
 * @param {string} [uiLanguage] - "es_CL" or "en_US".
 */
export function formatTakeoutSize(sizeBytes, uiLanguage) {
    if (typeof sizeBytes !== "number" || !Number.isFinite(sizeBytes) || sizeBytes < 0) {
        return "";
    }
    const { unit, bytes } = SIZE_UNITS.find(entry => sizeBytes >= entry.bytes) ?? SIZE_UNITS.at(-1);
    const options = {
        style:                 "unit",
        unit,
        // "22 bytes": the short form of a byte is "22 byte".
        unitDisplay:           unit === "byte" ? "long" : "short",
        maximumFractionDigits: unit === "byte" ? 0 : 1,
    };
    const value = sizeBytes / bytes;
    try {
        return new Intl.NumberFormat(localeOf(uiLanguage), options).format(value);
    } catch {
        return new Intl.NumberFormat("en-US", options).format(value);
    }
}
