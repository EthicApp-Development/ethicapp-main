import { getStatusCode } from "../../common/modules/session-status.js";

// Who may read and write a group's chat. The room routes of
// controllers/group-messages.js and the composing signal handlers of the
// sockets (epic #601) apply the same rules, read on every call
// (helpers/chat-rooms.js): nothing is cached, so a phase started by the
// deadline runner (#1105) closes the previous phase's chat for the very next
// request or signal.
//
// A group's chat is its phase's room (helpers/chat-rooms.js, #1373).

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
