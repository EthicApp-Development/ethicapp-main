import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { getStatusCode } from "../../common/modules/session-status.js";

// Who may read and write a group's chat. The chat routes of
// controllers/group-messages.js, the room routes and the composing signal
// handlers of the sockets (epic #601) apply the same rules, read on every
// call: nothing is cached, so a phase started by the deadline runner (#1105)
// closes the previous phase's chat for the very next request or signal.
//
// A group's chat is its phase's room (helpers/chat-rooms.js, #1373); the
// question a legacy route or signal names plays no part in it.

// Legacy: only the legacy chat routes and composing payload read a group's
// chat by group; #1380 removes this statement and
// resolveGroupChatAccessContext() with them. chatAccessOf() stays for the
// room routes.
export const GROUP_CHAT_ACCESS_SQL = `
    SELECT t.id AS group_id,
           t.stageid AS phase_id,
           s.id AS session_id,
           s.creator,
           s.current_stage,
           s.status,
           st.chat,
           EXISTS (
               SELECT 1
               FROM teamusers AS tu
               WHERE tu.tmid = t.id
                 AND tu.uid = $3
           ) AS is_group_member
    FROM teams AS t
    INNER JOIN stages AS st
        ON st.id = t.stageid
    INNER JOIN sessions AS s
        ON s.id = st.sesid
    WHERE t.id = $1
      AND ($2::integer IS NULL OR t.stageid = $2)
    LIMIT 1
`;

/**
 * The access rules on a row with `creator`, `current_stage`, `status`,
 * `chat`, `phase_id` and `is_group_member`. Pure.
 *
 * - `canRead`: a member of the group (role `A`) or the activity's teacher
 *   (role `P`, the session's creator).
 * - `canPost`: `canRead`, and the phase accepts messages: it has chat, is
 *   the session's current phase and the session is in progress.
 *
 * @param {Object} row
 * @param {{ userId: number|string, role: string }} requester
 * @returns {{ canRead: boolean, canPost: boolean }}
 */
export function chatAccessOf(row, { userId, role }) {
    const isTeacherOwner = role === "P" && Number(row.creator) === Number(userId);
    const isStudentMember = role === "A" && row.is_group_member === true;
    const activeStatus = getStatusCode("in_progress");
    const isActiveChatPhase = Boolean(row.chat)
        && Number(row.current_stage) === Number(row.phase_id)
        && Number(row.status) === Number(activeStatus);
    const canRead = isTeacherOwner || isStudentMember;
    return { canRead, canPost: canRead && isActiveChatPhase };
}

/**
 * The access of a user to a group's chat.
 *
 * Legacy: #1380 removes it with the legacy chat routes and composing payload.
 *
 * @param {Object} request
 * @param {number|string} request.groupId
 * @param {number|string|null} [request.phaseId] - When given, the group must
 *     belong to this phase.
 * @param {number|string} request.userId
 * @param {string} request.role - `A` or `P`; any other role reads nothing.
 * @param {Object} [dependencies] - Replaced in tests.
 * @param {Function} [dependencies.query=rpg2.execSQL]
 * @returns {Promise<{ phaseId: number, sessionId: number, groupId: number,
 *     canRead: boolean, canPost: boolean } | null>} null when the group does
 *     not exist or does not belong to the phase.
 */
export async function resolveGroupChatAccessContext(
    { groupId, phaseId = null, userId, role },
    { query = rpg2.execSQL } = {}
) {
    const rows = await query({
        sql:       GROUP_CHAT_ACCESS_SQL,
        dbcon:     config.dbconnString,
        sqlParams: [
            Number(groupId),
            phaseId == null ? null : Number(phaseId),
            Number(userId),
        ],
    });

    if (rows.length === 0) {
        return null;
    }

    const row = rows[0];
    return {
        phaseId:   Number(row.phase_id),
        sessionId: Number(row.session_id),
        groupId:   Number(row.group_id),
        ...chatAccessOf(row, { userId, role }),
    };
}
