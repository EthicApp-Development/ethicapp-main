// The corrections made to a running activity (epic #1414, #1423, wave 4
// contract 25), for the teacher's dashboard: the item revisions that text
// corrections stored (`item_instance_revisions`, V59) and the phase restarts
// (`phase_restarts`, V59). Both tables are append-only, so the history only
// grows.
//
// Neither list names who made a correction or a restart: only the activity's
// teacher, or an administrator impersonating them, can write them, and the
// response carries no user ids.

import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";

// $1 session id. One row when the session has an activity.
export const ACTIVITY_EXISTS_SQL = `
    SELECT 1 AS found
    FROM activity
    WHERE session = $1
    LIMIT 1
`;

// $1 session id. The revisions from 2 onwards of the activity's item
// instances, oldest first. Revision 1 is the definition the phase started
// with: the corrector inserts it lazily, and it is not a correction.
export const ITEM_REVISIONS_SQL = `
    SELECT r.item_instance_id,
           ii.phase_id,
           st.number AS phase_number,
           ii.item_key,
           r.revision,
           r.corrected_at,
           r.reason,
           (ii.superseded_at IS NOT NULL) AS superseded
    FROM item_instance_revisions AS r
    INNER JOIN item_instances AS ii
        ON ii.id = r.item_instance_id
    INNER JOIN stages AS st
        ON st.id = ii.phase_id
    WHERE ii.session_id = $1
      AND r.revision >= 2
    ORDER BY r.corrected_at ASC, r.item_instance_id ASC, r.revision ASC
`;

// $1 session id. The activity's phase restarts, oldest first.
export const PHASE_RESTARTS_SQL = `
    SELECT pr.id,
           pr.phase_id,
           st.number AS phase_number,
           pr.restarted_at,
           pr.reason,
           pr.structural_correction,
           pr.superseded_instances,
           pr.closed_rooms,
           pr.cancelled_jobs
    FROM phase_restarts AS pr
    INNER JOIN stages AS st
        ON st.id = pr.phase_id
    WHERE pr.session_id = $1
    ORDER BY pr.restarted_at ASC, pr.id ASC
`;

function isoTime(value) {
    if (value === null || value === undefined) {
        return null;
    }
    const time = value instanceof Date ? value : new Date(value);
    return Number.isNaN(time.getTime()) ? null : time.toISOString();
}

function textOrNull(value) {
    return typeof value === "string" && value !== "" ? value : null;
}

/**
 * The `items` of the history from ITEM_REVISIONS_SQL's rows.
 * @param {Array<Object>} rows
 * @returns {Array<{ itemInstanceId: number, phaseId: number, phaseNumber: number,
 *   itemKey: string, revision: number, correctedAt: string|null,
 *   reason: string|null, superseded: boolean }>}
 */
export function correctionHistoryItems(rows) {
    return (Array.isArray(rows) ? rows : []).map(row => ({
        itemInstanceId: Number(row.item_instance_id),
        phaseId:        Number(row.phase_id),
        phaseNumber:    Number(row.phase_number),
        itemKey:        String(row.item_key),
        revision:       Number(row.revision),
        correctedAt:    isoTime(row.corrected_at),
        reason:         textOrNull(row.reason),
        superseded:     row.superseded === true,
    }));
}

/**
 * The `restarts` of the history from PHASE_RESTARTS_SQL's rows.
 * @param {Array<Object>} rows
 * @returns {Array<{ id: number, phaseId: number, phaseNumber: number,
 *   restartedAt: string|null, reason: string|null, structuralCorrection: boolean,
 *   supersededInstances: number, closedRooms: number, cancelledJobs: number }>}
 */
export function correctionHistoryRestarts(rows) {
    return (Array.isArray(rows) ? rows : []).map(row => ({
        id:                   Number(row.id),
        phaseId:              Number(row.phase_id),
        phaseNumber:          Number(row.phase_number),
        restartedAt:          isoTime(row.restarted_at),
        reason:               textOrNull(row.reason),
        structuralCorrection: row.structural_correction === true,
        supersededInstances:  Number(row.superseded_instances),
        closedRooms:          Number(row.closed_rooms),
        cancelledJobs:        Number(row.cancelled_jobs),
    }));
}

/**
 * The corrections made to the activity of session `sessionId`.
 *
 * @param {number} sessionId
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.query] rpg2.execSQL's contract.
 * @returns {Promise<{ items: Array<Object>, restarts: Array<Object> }|null>}
 *   null when the session has no activity.
 */
export async function readCorrectionHistory(sessionId, { query = rpg2.execSQL } = {}) {
    const read = sql => query({
        dbcon:     config.dbconnString,
        sql,
        sqlParams: [rpg2.param("plain", sessionId)],
    });

    const activity = await read(ACTIVITY_EXISTS_SQL);
    if (!Array.isArray(activity) || activity.length === 0) {
        return null;
    }
    const [revisions, restarts] = await Promise.all([
        read(ITEM_REVISIONS_SQL),
        read(PHASE_RESTARTS_SQL),
    ]);
    return {
        items:    correctionHistoryItems(revisions),
        restarts: correctionHistoryRestarts(restarts),
    };
}
