/**
 * Who may advance an activity's phases: a teacher (role P) who created the
 * activity's session and whose account is not anonymized. It is the rule with
 * which teacher-activity-writes.js opens and advances an activity (#905).
 * Starting the next phase checks it here before its transaction, so a
 * refusal answers as the other endpoints do, and again inside the
 * transaction, under lock (helpers/phase-start-helper.js, #906). The
 * dashboard's owner-only reads use it too: the students' pseudonym numbers
 * and a phase's groups with their letters (#897).
 *
 * An administrator impersonating the teacher passes: impersonation signs the
 * session in as the teacher, with role P (controllers/users/impersonation.js).
 *
 * The checks send the error response themselves and resolve to null when the
 * request must stop:
 * - 401 without a signed-in user, 403 for any role other than P (P or A for
 *   the owner-or-participant checks below), checked before any lookup;
 * - 404 when the session or phase does not exist, and the same 404 when it
 *   exists but the requester does not own it or the account is anonymized,
 *   so the answer does not reveal that it exists (#923).
 *
 * The check is a read, not a lock.
 */
import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { requireRole } from "./auth-helper.js";
import { itemTypeNotAvailableRefusal, unavailableItemTypes } from "./design-availability.js";

// $1 session id, $2 requester id. One row when the session exists.
export const SESSION_OWNERSHIP_SQL = `
    SELECT s.id AS session_id,
           COALESCE(s.creator = requester.id, false) AS owned
    FROM sessions AS s
    LEFT JOIN users AS requester
        ON requester.id = $2
       AND requester.anonymized_at IS NULL
    WHERE s.id = $1
`;

// $1 phase id, $2 requester id. One row when the phase exists.
export const PHASE_OWNERSHIP_SQL = `
    SELECT s.id AS session_id,
           COALESCE(s.creator = requester.id, false) AS owned
    FROM stages AS st
    INNER JOIN sessions AS s
        ON s.id = st.sesid
    LEFT JOIN users AS requester
        ON requester.id = $2
       AND requester.anonymized_at IS NULL
    WHERE st.id = $1
`;

function positiveInteger(value) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// The route-level code of requirePhaseOwner's 404 (wave 4 contract 21).
export const PHASE_NOT_FOUND_CODE = "PHASE_NOT_FOUND";

// `notFoundCode`, when given, is sent as `code` with every 404.
async function requireOwner(req, res, { id, sql, notFound, notFoundCode = null }) {
    if (!requireRole(req, res, "P")) {
        return null;
    }

    const notFoundBody = notFoundCode === null
        ? { error: notFound }
        : { error: notFound, code: notFoundCode };
    const resourceId = positiveInteger(id);
    if (resourceId === null) {
        res.status(404).json(notFoundBody);
        return null;
    }

    const rows = await rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql,
        sqlParams: [
            rpg2.param("plain", resourceId),
            rpg2.param("plain", req.session.uid),
        ],
    });

    // Another teacher's activity is answered as an unknown one (#923).
    if (rows.length === 0 || rows[0].owned !== true) {
        res.status(404).json(notFoundBody);
        return null;
    }

    return { resourceId, sessionId: Number(rows[0].session_id) };
}

/**
 * Lets the request through only for the owner of session `sessionId`.
 *
 * @param {Object} req - Express request.
 * @param {Object} res - Express response.
 * @param {number|string} sessionId - The session id from the route.
 * @returns {Promise<{sessionId: number}|null>} null once a response was sent.
 */
export async function requireSessionOwner(req, res, sessionId) {
    const owner = await requireOwner(req, res, {
        id:       sessionId,
        sql:      SESSION_OWNERSHIP_SQL,
        notFound: "Session not found.",
    });
    return owner && { sessionId: owner.sessionId };
}

/**
 * Lets the request through only for the owner of the session that phase
 * `phaseId` belongs to (`stages.sesid`). Its 404 is `{ "error": "Phase not
 * found.", "code": "PHASE_NOT_FOUND" }`, for every caller (wave 4 contract
 * 21 of epic #1414).
 *
 * @param {Object} req - Express request.
 * @param {Object} res - Express response.
 * @param {number|string} phaseId - The phase (stage) id from the route.
 * @returns {Promise<{phaseId: number, sessionId: number}|null>} null once a
 *   response was sent.
 */
export async function requirePhaseOwner(req, res, phaseId) {
    const owner = await requireOwner(req, res, {
        id:           phaseId,
        sql:          PHASE_OWNERSHIP_SQL,
        notFound:     "Phase not found.",
        notFoundCode: PHASE_NOT_FOUND_CODE,
    });
    return owner && { phaseId: owner.resourceId, sessionId: owner.sessionId };
}

// --- Launching, and reading as a participant (#910, #923) ------------------
// The owner rule above also guards finishing and archiving an activity and
// reading its phases, responses, groups and statistics. Launching adds the
// design's check. The endpoints the student app calls let in a participant
// too, for one phase or for a whole session; both owner-or-participant checks
// share requireOwnerOrParticipant.

// $1 design id, $2 requester id. One row when the design exists, with its
// stored completeness (#1325) and its document, whose item types say whether
// it is available (#1331).
export const DESIGN_LAUNCH_SQL = `
    SELECT d.id AS design_id,
           COALESCE(d.creator = $2, false) AS owned,
           d.complete,
           d.design
    FROM designs AS d
    WHERE d.id = $1
`;

// The refusal code of a launch with a design that is not complete.
export const DESIGN_INCOMPLETE_CODE = "DESIGN_INCOMPLETE";

// The owner and participant flags of session `s` for `requester`, a users row
// joined only while the account is not anonymized. A participant is a user
// enrolled in the session (sesusers), the rule of the socket rooms
// (sockets/socket-room-access.js).
const OWNER_OR_PARTICIPANT_COLUMNS = `
           COALESCE(s.creator = requester.id, false) AS owned,
           EXISTS (
               SELECT 1
               FROM sesusers AS su
               WHERE su.sesid = s.id
                 AND su.uid = requester.id
           ) AS participant`;

// $1 phase id, $2 requester id. One row when the phase exists.
export const PHASE_ACCESS_SQL = `
    SELECT st.id AS phase_id,
           s.id AS session_id,${OWNER_OR_PARTICIPANT_COLUMNS}
    FROM stages AS st
    INNER JOIN sessions AS s
        ON s.id = st.sesid
    LEFT JOIN users AS requester
        ON requester.id = $2
       AND requester.anonymized_at IS NULL
    WHERE st.id = $1
`;

// $1 session id, $2 requester id. One row when the session exists.
export const SESSION_ACCESS_SQL = `
    SELECT s.id AS session_id,${OWNER_OR_PARTICIPANT_COLUMNS}
    FROM sessions AS s
    LEFT JOIN users AS requester
        ON requester.id = $2
       AND requester.anonymized_at IS NULL
    WHERE s.id = $1
`;

/**
 * Lets a teacher launch an activity with design `designId` only when the
 * design is theirs: an activity puts its design in use, which keeps it from
 * being deleted, and only its creator may do that. A public design of
 * another teacher is imported first (POST /designs/:id/duplicate); the
 * launch page offers only the teacher's own designs. Run it after
 * requireSessionOwner, which already refuses an anonymized account.
 *
 * Answers 401 without a signed-in user, 403 for any role other than P, and
 * the same 404 for an unknown design and for another teacher's (#923).
 *
 * The teacher's design must also be available and complete:
 * - every item type it uses must be available in the item type registry
 *   (#1331, decision D of epic #1321). Otherwise it answers 409 with
 *   ITEM_TYPE_NOT_AVAILABLE_CODE (helpers/design-availability.js) and the
 *   unavailable types, before completeness: such a design is incomplete too,
 *   but the teacher cannot complete it, so the answer gives the reason;
 * - its stored completeness (`designs.complete`, which every save computes,
 *   #1325) must be true. Otherwise it answers 409 with DESIGN_INCOMPLETE_CODE,
 *   also for a design with no stored completeness, such as a v1 design the
 *   cutover has not converted.
 * `requireComplete: false` skips both checks, for the reads that prepare a
 * launch and report the design's state themselves.
 *
 * @param {Object} req - Express request.
 * @param {Object} res - Express response.
 * @param {number|string} designId - The design id from the request.
 * @param {{requireComplete?: boolean}} [options]
 * @returns {Promise<{designId: number}|null>} null once a response was sent.
 */
export async function requireLaunchableDesign(req, res, designId, { requireComplete = true } = {}) {
    if (!requireRole(req, res, "P")) {
        return null;
    }

    const id = positiveInteger(designId);
    if (id === null) {
        res.status(404).json({ error: "Design not found." });
        return null;
    }

    const rows = await rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql:       DESIGN_LAUNCH_SQL,
        sqlParams: [
            rpg2.param("plain", id),
            rpg2.param("plain", req.session.uid),
        ],
    });

    if (rows.length === 0 || rows[0].owned !== true) {
        res.status(404).json({ error: "Design not found." });
        return null;
    }
    const notAvailable = requireComplete ? unavailableItemTypes(rows[0].design) : null;
    if (notAvailable !== null && notAvailable.length > 0) {
        const refusal = itemTypeNotAvailableRefusal(notAvailable);
        res.status(refusal.status).json(refusal.body);
        return null;
    }
    if (requireComplete && rows[0].complete !== true) {
        res.status(409).json({
            error: "This design is not complete and cannot be launched.",
            code:  DESIGN_INCOMPLETE_CODE,
        });
        return null;
    }

    return { designId: id };
}

/*
 * The owner-or-participant rule, for the resource `id` that `sql` looks up
 * (a phase or a session). It lets through the session's owner (role P) or a
 * student (role A) enrolled in it, while the requester's account is not
 * anonymized. With `subjectUserId`, the user whose data the request asks for,
 * a student passes only for themselves; the owner may ask for anyone.
 *
 * 401 without a signed-in user and 403 for any other role, before any lookup.
 * Every other refusal is the same 404 with `notFound` (#923).
 */
async function requireOwnerOrParticipant(req, res, { id, sql, notFound, subjectUserId }) {
    if (!requireRole(req, res, ["P", "A"])) {
        return null;
    }

    const resourceId = positiveInteger(id);
    const otherStudent = req.session.role === "A"
        && subjectUserId !== undefined
        && Number(subjectUserId) !== Number(req.session.uid);
    if (resourceId === null || otherStudent) {
        res.status(404).json({ error: notFound });
        return null;
    }

    const rows = await rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql,
        sqlParams: [
            rpg2.param("plain", resourceId),
            rpg2.param("plain", req.session.uid),
        ],
    });

    // A teacher passes only as the owner: the teacher's own enrolment in the
    // session (POST /sessions) does not make them a participant.
    const allowed = rows.length > 0 && (req.session.role === "P"
        ? rows[0].owned === true
        : rows[0].participant === true);
    if (!allowed) {
        res.status(404).json({ error: notFound });
        return null;
    }

    return { resourceId, sessionId: Number(rows[0].session_id) };
}

/**
 * Lets the request through for the owner of the session of phase `phaseId`
 * (role P, as requirePhaseOwner) or for a student (role A) enrolled in that
 * session, while the requester's account is not anonymized. With
 * `subjectUserId`, the user whose data the request asks for, a student passes
 * only for themselves; the owner may ask for anyone.
 *
 * Answers 401 without a signed-in user and 403 for any other role, before any
 * lookup. An unknown phase, a teacher who does not own the session, a student
 * who does not participate in it and a student asking for another user all
 * get the same 404, so the answer does not reveal that the phase exists
 * (#923).
 *
 * @param {Object} req - Express request.
 * @param {Object} res - Express response.
 * @param {number|string} phaseId - The phase id from the route.
 * @param {{subjectUserId?: number|string}} [options]
 * @returns {Promise<{phaseId: number, sessionId: number}|null>} null once a
 *   response was sent.
 */
export async function requirePhaseOwnerOrParticipant(req, res, phaseId, { subjectUserId } = {}) {
    const access = await requireOwnerOrParticipant(req, res, {
        id:       phaseId,
        sql:      PHASE_ACCESS_SQL,
        notFound: "Phase not found.",
        subjectUserId,
    });
    return access && { phaseId: access.resourceId, sessionId: access.sessionId };
}

/**
 * Lets the request through for the owner of session `sessionId` (role P,
 * `sessions.creator`, as requireSessionOwner) or for a student (role A)
 * enrolled in it (`sesusers`), while the requester's account is not
 * anonymized. With `subjectUserId`, the user whose data the request asks for,
 * a student passes only for themselves; the owner may ask for anyone. It is
 * the session-level twin of requirePhaseOwnerOrParticipant, with the same
 * rule (#925).
 *
 * Answers, and sends:
 * - 401 without a signed-in user, and 403 for any role other than P or A,
 *   before any lookup;
 * - 404 `{ "error": "Session not found." }` for an id that is not a positive
 *   integer, an unknown session, a teacher who does not own it (being
 *   enrolled in it is not enough), a student not enrolled in it, an
 *   anonymized account, and a student asking for another user (this last
 *   one without a query). The body is the same in every case, so the answer
 *   does not reveal that the session exists (#923).
 *
 * An endpoint that only students may call (role A) checks the role itself
 * first: this check lets the owner through too. Like the other checks here it
 * is a read, not a lock.
 *
 * @param {Object} req - Express request.
 * @param {Object} res - Express response.
 * @param {number|string} sessionId - The session id from the route.
 * @param {{subjectUserId?: number|string}} [options]
 * @returns {Promise<{sessionId: number}|null>} null once a response was sent.
 */
export async function requireSessionOwnerOrParticipant(
    req,
    res,
    sessionId,
    { subjectUserId } = {},
) {
    const access = await requireOwnerOrParticipant(req, res, {
        id:       sessionId,
        sql:      SESSION_ACCESS_SQL,
        notFound: "Session not found.",
        subjectUserId,
    });
    return access && { sessionId: access.sessionId };
}

/**
 * Whether user `userId` is a participant of session `sessionId`: enrolled in
 * it (`sesusers`) with an account that is not anonymized. It is the
 * participant half of requireSessionOwnerOrParticipant's rule, with the same
 * query, for a caller that answers the refusal itself, such as the response
 * submission policy (#927). It checks no role and sends nothing; an unknown
 * session, or an id that is not a positive integer, is not participated in.
 *
 * @param {number|string} sessionId - The session id from the route.
 * @param {number|string} userId - The requester's id.
 * @returns {Promise<boolean>}
 */
export async function isSessionParticipant(sessionId, userId) {
    const id = positiveInteger(sessionId);
    if (id === null) {
        return false;
    }

    const rows = await rpg2.execSQL({
        dbcon:     config.dbconnString,
        sql:       SESSION_ACCESS_SQL,
        sqlParams: [
            rpg2.param("plain", id),
            rpg2.param("plain", userId),
        ],
    });

    return rows.length > 0 && rows[0].participant === true;
}
