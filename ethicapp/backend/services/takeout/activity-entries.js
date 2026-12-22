import {
    groupBy,
    toIsoDateTime,
    toLocalId,
} from "./activity-document-common.js";

/**
 * The entries of the activity documents of a teacher's takeout package
 * (#1301, epic #1296): what an activity exporter's entries share
 * (activity-exporter.js). The generic item model's exporter builds them
 * (generic-activity-entries.js).
 *
 * Builder contract, shared with the case and design builders (#1300); the
 * package assembly (#1302) writes each entry to the zip and lists it in the
 * manifest:
 *
 *     buildActivityEntries({ userId, dbQuery?, now?, logger? })
 *         => Promise<{ entries: Array<{ path, kind, mediaType, document }> }>
 *
 * - One entry per activity of the teacher: each session the teacher created
 *   (`sessions.creator = userId`) that was launched (has an `activity` row),
 *   finished or not, archived or not. A session created but never launched
 *   has no design and no phase, and is left out, as the activities list
 *   leaves it out.
 * - Entries are in session id order, which is creation order. `path` is
 *   `activities/<n>/activity.json`, `n` the position from 1; the session id
 *   stays out of the path (canonical-schemas/takeout/README.md).
 * - `kind` is `activity_document` and `mediaType` `application/json`.
 * - `document` is a plain object, valid against the exporter's schema. The
 *   assembly serializes it.
 * - Nothing is written: no file, no zip, no database row. Only stored data is
 *   read: no AI service is called, and `raw_payload` is never exported
 *   (#1296, review decision 6 as amended during wave 1). No participant
 *   email and no device is read.
 */

export const ACTIVITY_ENTRY_KIND = "activity_document";
export const ACTIVITY_ENTRY_MEDIA_TYPE = "application/json";

/**
 * The package path of the activity at `position` (from 1).
 * @param {number} position
 * @returns {string}
 */
export function activityEntryPath(position) {
    if (!Number.isSafeInteger(position) || position < 1) {
        throw new RangeError("An activity position is a positive integer.");
    }
    return `activities/${position}/activity.json`;
}

/** Rows grouped by their `session_id`, in order. */
export function bySession(rows) {
    return groupBy(rows, row => toLocalId(row.session_id));
}

/** The rows of `sessionId` in a map bySession() built. */
export function rowsOf(map, sessionId) {
    return map.get(sessionId) ?? [];
}

/**
 * The teacher and the export time of a package, checked.
 * @param {{ userId: unknown, now: () => (Date|number|string) }} options
 * @returns {{ teacherId: number, exportedAt: string }}
 */
export function exportContextOf({ userId, now }) {
    const teacherId = toLocalId(userId);
    if (teacherId === null) {
        throw new TypeError("buildActivityEntries needs the teacher's user id.");
    }
    const exportedAt = toIsoDateTime(now());
    if (exportedAt === null) {
        throw new TypeError("buildActivityEntries needs a valid time for exportedAt.");
    }
    return { teacherId, exportedAt };
}

/**
 * The entries of activity documents, in the order given: the n-th document
 * at `activities/<n>/activity.json`.
 * @param {object[]} documents
 */
export function toActivityEntries(documents) {
    return documents.map((document, index) => ({
        path:      activityEntryPath(index + 1),
        kind:      ACTIVITY_ENTRY_KIND,
        mediaType: ACTIVITY_ENTRY_MEDIA_TYPE,
        document,
    }));
}
