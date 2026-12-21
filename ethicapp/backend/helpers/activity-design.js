import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";

// The design an activity runs (#1368, epic #1364, roadmap #1294 decision 1).
//
// Launch copies the design's document into `activity.design_snapshot`, with
// its `schemaVersion` in `activity.design_schema_version`
// (helpers/activity-launch-helper.js), and the runtime reads that copy in
// place of the live design, so a design edited after launch (epic decision D)
// does not change the activities launched from it.
//
// Legacy fallback (epic decision A): an activity launched before the snapshot
// existed, or inserted by an integration fixture, has no snapshot, and its
// design is the live one (`designs.design` through `activity.design`). #1380
// removes the fallback when it wipes those activities and makes the snapshot
// NOT NULL.
//
// A session launched more than once has several `activity` rows; the latest
// one is the activity, as phase start reads it.
//
// The document is returned as stored: an `ethicapp-design/v2` document whose
// phases carry their keys, or, through the fallback, whatever the live design
// holds. Only the document is copied: the design's row fields (case,
// language, visibility) are still read from `designs`.

/**
 * The SQL expression of the document an activity runs, for the queries that
 * read it among other columns. `activityAlias` names the `activity` row and
 * `designAlias` the `designs` row joined on `activity.design`.
 * @param {string} [activityAlias="a"]
 * @param {string} [designAlias="d"]
 * @returns {string}
 */
export function activityDesignDocumentSql(activityAlias = "a", designAlias = "d") {
    // The live design is the fallback of activities without a snapshot;
    // #1380 removes it.
    return `COALESCE(${activityAlias}.design_snapshot, ${designAlias}.design)`;
}

// $1 session id. The document of the session's latest activity; no row when
// the session has no activity.
export const SESSION_ACTIVITY_DESIGN_DOCUMENT_SQL = `
    SELECT ${activityDesignDocumentSql("a", "d")} AS design
    FROM activity AS a
    LEFT JOIN designs AS d
        ON d.id = a.design
    WHERE a.session = $1
    ORDER BY a.id DESC
    LIMIT 1
`;

// $1 phase id. The phase's session and number, and the document of that
// session's latest activity; no row for an unknown phase, and a NULL design
// for a phase whose session has no activity.
export const PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL = `
    SELECT st.sesid AS session_id,
           st.number AS phase_number,
           ${activityDesignDocumentSql("a", "d")} AS design
    FROM stages AS st
    LEFT JOIN LATERAL (
        SELECT latest.design, latest.design_snapshot
        FROM activity AS latest
        WHERE latest.session = st.sesid
        ORDER BY latest.id DESC
        LIMIT 1
    ) AS a ON TRUE
    LEFT JOIN designs AS d
        ON d.id = a.design
    WHERE st.id = $1
`;

function parseDocument(value) {
    if (typeof value === "string") {
        try {
            return JSON.parse(value);
        } catch {
            return null;
        }
    }
    return value && typeof value === "object" ? value : null;
}

function positiveIntegerOrNull(value) {
    const number = Number(value);
    return Number.isInteger(number) && number > 0 ? number : null;
}

async function firstRow(query, sql, value) {
    const rows = await query({
        dbcon:     config.dbconnString,
        sql,
        sqlParams: [rpg2.param("plain", value)],
    });
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

/**
 * The phase numbered `number` (from 1) of a design document, or null when the
 * document has no such phase.
 * @param {Object|null} design
 * @param {number|string} number
 * @returns {Object|null}
 */
export function designPhaseByNumber(design, number) {
    const phases = Array.isArray(design?.phases) ? design.phases : [];
    const index = positiveIntegerOrNull(number);
    if (index === null || index > phases.length) {
        return null;
    }
    const phase = phases[index - 1];
    return phase && typeof phase === "object" ? phase : null;
}

/**
 * The document of the design the session's activity runs: its snapshot, or
 * the live design for an activity without one (the fallback above).
 * @param {number|string} sessionId
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.query=rpg2.execSQL] Called with
 *        `{ dbcon, sql, sqlParams }`; answers the rows.
 * @returns {Promise<Object|null>} null when the session has no activity.
 */
export async function getActivityDesign(sessionId, { query = rpg2.execSQL } = {}) {
    const id = positiveIntegerOrNull(sessionId);
    if (id === null) {
        return null;
    }
    const row = await firstRow(query, SESSION_ACTIVITY_DESIGN_DOCUMENT_SQL, id);
    return parseDocument(row?.design);
}

/**
 * The phase numbered `number` (from 1, as `stages.number`) of the design the
 * session's activity runs, with its key.
 * @param {number|string} sessionId
 * @param {number|string} number
 * @param {Object} [dependencies] As getActivityDesign's.
 * @returns {Promise<Object|null>} null when the session has no activity or its
 *          design has no such phase.
 */
export async function getActivityPhaseByNumber(sessionId, number, dependencies = {}) {
    if (positiveIntegerOrNull(number) === null) {
        return null;
    }
    return designPhaseByNumber(await getActivityDesign(sessionId, dependencies), number);
}

/**
 * The session and number of a phase (`stages`), and the document of the
 * design its activity runs.
 * @param {number|string} phaseId
 * @param {Object} [dependencies] As getActivityDesign's.
 * @returns {Promise<{ sessionId: number, number: number, design: Object|null }|null>}
 *          null for an unknown phase; `design` is null when the phase's
 *          session has no activity.
 */
export async function getActivityDesignByPhaseId(phaseId, { query = rpg2.execSQL } = {}) {
    const id = positiveIntegerOrNull(phaseId);
    if (id === null) {
        return null;
    }
    const row = await firstRow(query, PHASE_ACTIVITY_DESIGN_DOCUMENT_SQL, id);
    if (!row) {
        return null;
    }
    return {
        sessionId: Number(row.session_id),
        number:    Number(row.phase_number),
        design:    parseDocument(row.design),
    };
}

/**
 * The design phase of a phase (`stages` row), with its key: the phase of the
 * activity's design at the phase's number.
 * @param {number|string} phaseId
 * @param {Object} [dependencies] As getActivityDesign's.
 * @returns {Promise<Object|null>} null for an unknown phase, a session without
 *          an activity or a number the design has no phase for.
 */
export async function getActivityPhaseByPhaseId(phaseId, dependencies = {}) {
    const located = await getActivityDesignByPhaseId(phaseId, dependencies);
    return located ? designPhaseByNumber(located.design, located.number) : null;
}
