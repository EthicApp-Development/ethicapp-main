/**
 * Whether a student may submit a response to an item instance of the current
 * phase of an activity (`POST /activities/:id/response`, #927, epic #923), or
 * of the previous one just after an automatic advance (#1114). Responses
 * answer item instances (#1372, epic #1364): the request names one, and the
 * policy finds it among the session's instances, and refuses it once a
 * phase restart superseded it (epic #1414, #1430).
 *
 * The route checks role A first. This policy then answers one request with
 * either the phase and item instance the response goes to, or one refusal
 * with a stable code the student app maps to a localized message:
 *
 * | Reason                                         | Status | Code                    |
 * |------------------------------------------------|--------|-------------------------|
 * | unknown session, student not enrolled in it,   | 404    | SESSION_NOT_FOUND       |
 * | or anonymized account                          |        |                         |
 * | the activity is finished, or archived          | 409    | ACTIVITY_FINISHED       |
 * | the activity has no current phase              | 409    | NO_ACTIVE_PHASE         |
 * | the phase answered (`phaseId` in the payload,  | 409    | PHASE_CHANGED           |
 * | or else the item instance's phase) is not the  |        |                         |
 * | current phase, nor the previous one within the |        |                         |
 * | grace window below                             |        |                         |
 * | the item instance is not in the session, or is | 400    | QUESTION_NOT_IN_PHASE   |
 * | not in the `phaseId` given                     |        |                         |
 * | the item instance is superseded (a phase       | 409    | ITEM_SUPERSEDED         |
 * | restart replaced it)                           |        |                         |
 *
 * The checks run in that order, except that without `phaseId` the item
 * instance is read, and checked as not superseded, before the phase check,
 * since its phase is the one answered. The first check reuses the participant rule of the activity
 * endpoints (isSessionParticipant), so a session the student is not enrolled
 * in is answered as an unknown one and its state is never read. That refusal
 * is also logged as a security event, with ids only. No check depends on
 * the design (#1372).
 *
 * Grace window after an automatic advance (#1114, epic #1105). When the
 * deadline runner of a hard-mode activity started the current phase
 * (`start_trigger = 'deadline'`) less than DEADLINE_GRACE_WINDOW_SECONDS ago,
 * a response to the session's immediately previous phase (the
 * highest-numbered phase below the current one) is accepted as if that
 * phase were current, and the decision names that phase, so the response is
 * stored against it. This keeps the drafts the student app sends at the
 * deadline (#1118). Every other phase that is not the current one is still
 * refused with PHASE_CHANGED: after a teacher's start, after the window, an
 * older phase, a phase of another session, and any phase while the first one
 * is current. The elapsed time is measured by the database (`now() -
 * started_at`), the clock that wrote `started_at`, so the server's clock does
 * not matter.
 *
 * Groups are deliberately not checked: a student without a group in a team
 * phase joined after the groups were formed, and may still submit (epic #923,
 * decision of 2026-10-31; placing them in a group is #930). The previous
 * phase in the grace window follows the same rule: it must belong to the
 * session the student is enrolled in, and no group in it is required.
 *
 * Validating the response body is left to the route, through the item type
 * registry, with the item instance found here. Like the other access checks,
 * this is a read, not a lock: a phase that changes between the check and the
 * write is not caught. A restart that supersedes the instance in between is:
 * the store locks the instance and answers ITEM_SUPERSEDED too
 * (helpers/response-store.js, wave 4 contract 19).
 */
import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { getStatusCode } from "../../common/modules/session-status.js";
import { isSessionParticipant } from "./activity-owner-helper.js";
import { summarizeSecurityRefusal } from "./log-safety.js";

export const STUDENT_RESPONSE_REFUSED_EVENT = "student_response_refused";

// How long, after the deadline runner starts a phase, the phase before it
// still takes answers (#1114). Not configurable: the student app sends its
// drafts at the deadline and right after the advance (#1118), well within it.
export const DEADLINE_GRACE_WINDOW_SECONDS = 15;

export const RESPONSE_REFUSAL_CODES = Object.freeze({
    SESSION_NOT_FOUND:     "SESSION_NOT_FOUND",
    ACTIVITY_FINISHED:     "ACTIVITY_FINISHED",
    NO_ACTIVE_PHASE:       "NO_ACTIVE_PHASE",
    PHASE_CHANGED:         "PHASE_CHANGED",
    QUESTION_NOT_IN_PHASE: "QUESTION_NOT_IN_PHASE",
    ITEM_SUPERSEDED:       "ITEM_SUPERSEDED",
});

const FINISHED_STATUS = getStatusCode("finished");

/**
 * The refusal of a response to an item instance a phase restart superseded
 * (wave 4 contract 19): the policy's, and the route's when the store finds it
 * superseded under its lock (helpers/response-store.js).
 */
export const ITEM_SUPERSEDED_REFUSAL = Object.freeze({
    status: 409,
    code:   RESPONSE_REFUSAL_CODES.ITEM_SUPERSEDED,
    error:  "The phase was restarted and this item was replaced. Reload it to answer again.",
});

// $1 session id. The session's state; one row when the session exists. For
// the grace window: what started the current phase, the seconds since it
// started by the database's clock, and the session's phase before it. All
// three are null without a current phase; the last two also for a phase
// started before V45 (no started_at) and for the first phase (no previous
// one). No activity is read: no check depends on its design (#1372).
export const STUDENT_RESPONSE_SESSION_SQL = `
    SELECT s.status,
           COALESCE(s.archived, false) AS archived,
           s.current_stage,
           current_phase.start_trigger AS current_phase_start_trigger,
           EXTRACT(EPOCH FROM (now() - current_phase.started_at))
               AS current_phase_seconds_since_start,
           (
               SELECT previous_phase.id
               FROM stages AS previous_phase
               WHERE previous_phase.sesid = s.id
                 AND previous_phase.number < current_phase.number
               ORDER BY previous_phase.number DESC, previous_phase.id DESC
               LIMIT 1
           ) AS previous_phase_id
    FROM sessions AS s
    LEFT JOIN stages AS current_phase
        ON current_phase.id = s.current_stage
    WHERE s.id = $1
`;

// $1 phase id. What started the phase and the seconds since, by the
// database's clock; no row for an unknown phase.
export const PHASE_START_SQL = `
    SELECT start_trigger,
           EXTRACT(EPOCH FROM (now() - started_at)) AS seconds_since_start
    FROM stages
    WHERE id = $1
`;

// $1 item instance id, $2 session id. The item instance, when it belongs to
// the session (V56), and whether a restart superseded it.
export const STUDENT_RESPONSE_ITEM_INSTANCE_SQL = `
    SELECT id, phase_id, item_key, item_type, definition, revision,
           superseded_at IS NOT NULL AS superseded
    FROM item_instances
    WHERE id = $1
      AND session_id = $2
    LIMIT 1
`;

function positiveInteger(value) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function refusal(status, code, error) {
    return { allowed: false, status, code, error };
}

/**
 * Whether a phase was started by the deadline runner less than
 * DEADLINE_GRACE_WINDOW_SECONDS ago, so that the phase before it still takes
 * answers (#1114).
 *
 * @param {Object} phase
 * @param {string|null} phase.startTrigger - `stages.start_trigger`.
 * @param {number|string|null} phase.secondsSinceStart - Measured by the
 *     database; PostgreSQL's EXTRACT returns it as a numeric string.
 */
export function isWithinDeadlineGraceWindow({ startTrigger, secondsSinceStart }) {
    if (startTrigger !== "deadline" || secondsSinceStart == null) {
        return false;
    }
    const seconds = Number(secondsSinceStart);
    return Number.isFinite(seconds) && seconds < DEADLINE_GRACE_WINDOW_SECONDS;
}

// Whether `phaseId`, which is not the current phase, may still be answered:
// it is the session's previous phase, and the current one started at its
// deadline within the grace window.
function acceptsPreviousPhaseAnswer(session, phaseId) {
    return phaseId !== null
        && phaseId === positiveInteger(session.previous_phase_id)
        && isWithinDeadlineGraceWindow({
            startTrigger:      session.current_phase_start_trigger,
            secondsSinceStart: session.current_phase_seconds_since_start,
        });
}

async function readSession(sessionId) {
    const rows = await rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql:       STUDENT_RESPONSE_SESSION_SQL,
        sqlParams: [rpg2.param("plain", sessionId)],
    });
    return rows[0] ?? null;
}

async function readPhaseStart(phaseId) {
    const rows = await rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql:       PHASE_START_SQL,
        sqlParams: [rpg2.param("plain", phaseId)],
    });
    return rows[0] ?? null;
}

/**
 * Whether the phase before `phaseId` still takes answers because the
 * deadline runner started `phaseId` within the grace window. The student
 * state caches use it not to keep a phase's view of earlier answers while
 * they can still change.
 *
 * @param {number} phaseId
 * @param {Object} [dependencies]
 * @param {(phaseId: number) => Promise<Object|null>} [dependencies.readPhaseStart]
 *     A row of PHASE_START_SQL, or null.
 * @returns {Promise<boolean>}
 */
export async function previousPhaseTakesAnswers(phaseId, {
    readPhaseStart: readStart = readPhaseStart,
} = {}) {
    const row = await readStart(phaseId);
    return row !== null && isWithinDeadlineGraceWindow({
        startTrigger:      row.start_trigger,
        secondsSinceStart: row.seconds_since_start,
    });
}

async function findItemInstance({ itemInstanceId, sessionId }) {
    const rows = await rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql:       STUDENT_RESPONSE_ITEM_INSTANCE_SQL,
        sqlParams: [
            rpg2.param("plain", itemInstanceId),
            rpg2.param("plain", sessionId),
        ],
    });
    const row = rows[0];
    return row
        ? {
            id:         Number(row.id),
            phaseId:    Number(row.phase_id),
            itemKey:    row.item_key,
            itemType:   row.item_type,
            definition: typeof row.definition === "string"
                ? JSON.parse(row.definition)
                : row.definition,
            revision:   Number(row.revision),
            superseded: row.superseded === true,
        }
        : null;
}

/**
 * Decides whether student `userId` may answer item instance `itemInstanceId`
 * in session `sessionId`: in the current phase, or in the previous one within
 * the grace window.
 *
 * @param {Object} request
 * @param {number} request.sessionId - The session id from the route.
 * @param {number} request.userId - The signed-in student.
 * @param {number} request.itemInstanceId - The item instance answered.
 * @param {unknown} [request.phaseId] - The phase the student loaded, from the
 *     request; optional. Without it, the item instance's phase is the one
 *     answered.
 * @param {Object} [dependencies] - Tests replace the database reads.
 * @param {(sessionId: number, userId: number) => Promise<boolean>}
 *     [dependencies.isParticipant]
 * @param {(sessionId: number) => Promise<Object|null>} [dependencies.readSession]
 *     A row of STUDENT_RESPONSE_SESSION_SQL, or null.
 * @param {(lookup: {itemInstanceId: number, sessionId: number})
 *     => Promise<Object|null>} [dependencies.findItemInstance] The item
 *     instance `{ id, phaseId, itemKey, itemType, definition, revision,
 *     superseded }`.
 * @param {(message: string, entry: Object) => void} [dependencies.warn]
 * @returns {Promise<{allowed: true, phaseId: number, previousPhase: boolean,
 *     itemInstance: Object}|{allowed: false, status: number, code: string,
 *     error: string}>} `phaseId` is the phase the response goes to;
 *     `previousPhase` is true when that is the previous phase, accepted in
 *     the grace window.
 */
export async function evaluateStudentResponse({ sessionId, userId, itemInstanceId, phaseId }, {
    isParticipant = isSessionParticipant,
    readSession: readSessionState = readSession,
    findItemInstance: findInstance = findItemInstance,
    warn = console.warn,
} = {}) {
    // A session the student is not enrolled in is answered as an unknown
    // one, before anything about it is read (#923).
    if (!(await isParticipant(sessionId, userId))) {
        warn("[security] Refused a student response.", summarizeSecurityRefusal(
            STUDENT_RESPONSE_REFUSED_EVENT,
            { userId, sessionId }
        ));
        return refusal(404, RESPONSE_REFUSAL_CODES.SESSION_NOT_FOUND, "Session not found.");
    }

    const session = await readSessionState(sessionId);
    if (!session) {
        return refusal(404, RESPONSE_REFUSAL_CODES.SESSION_NOT_FOUND, "Session not found.");
    }

    // Finishing also clears the current phase, so this comes first.
    if (Number(session.status) === FINISHED_STATUS || session.archived === true) {
        return refusal(409, RESPONSE_REFUSAL_CODES.ACTIVITY_FINISHED,
            "The activity has finished and no longer accepts responses.");
    }

    const currentPhaseId = positiveInteger(session.current_stage);
    if (currentPhaseId === null) {
        return refusal(409, RESPONSE_REFUSAL_CODES.NO_ACTIVE_PHASE, "Session has no active phase.");
    }

    // The phase answered: the current one, or the previous one in the grace
    // window; null when it is neither.
    const answerablePhase = (answeredPhaseId) => {
        if (answeredPhaseId === currentPhaseId) {
            return currentPhaseId;
        }
        return acceptsPreviousPhaseAnswer(session, answeredPhaseId) ? answeredPhaseId : null;
    };
    const phaseChanged = () => refusal(409, RESPONSE_REFUSAL_CODES.PHASE_CHANGED,
        "The activity moved to another phase. Reload it to answer the current phase.");
    const notInPhase = () => refusal(400, RESPONSE_REFUSAL_CODES.QUESTION_NOT_IN_PHASE,
        "Item not found in the current phase.");
    const superseded = () => refusal(ITEM_SUPERSEDED_REFUSAL.status,
        ITEM_SUPERSEDED_REFUSAL.code, ITEM_SUPERSEDED_REFUSAL.error);

    const instanceId = positiveInteger(itemInstanceId);
    const loadedPhaseGiven = phaseId !== undefined && phaseId !== null;
    let targetPhaseId = null;
    if (loadedPhaseGiven) {
        targetPhaseId = answerablePhase(positiveInteger(phaseId));
        if (targetPhaseId === null) {
            return phaseChanged();
        }
    }

    const itemInstance = instanceId === null
        ? null
        : await findInstance({ itemInstanceId: instanceId, sessionId });
    if (!itemInstance) {
        return notInPhase();
    }

    if (loadedPhaseGiven && itemInstance.phaseId !== targetPhaseId) {
        return notInPhase();
    }
    if (itemInstance.superseded === true) {
        return superseded();
    }
    if (!loadedPhaseGiven) {
        targetPhaseId = answerablePhase(itemInstance.phaseId);
        if (targetPhaseId === null) {
            return phaseChanged();
        }
    }

    return {
        allowed:       true,
        phaseId:       targetPhaseId,
        previousPhase: targetPhaseId !== currentPhaseId,
        itemInstance,
    };
}
