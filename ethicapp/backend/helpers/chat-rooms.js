import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { chatAccessOf } from "./group-chat-access.js";

// Chat rooms (epic #1364, #1373; roadmap #1294, "Chat rooms"): one room per
// phase and group (`chat_rooms`, V56), so a phase with several items has one
// conversation per group. A room has an `opened_at` and, once closed (a
// phase restart), a `closed_at`; at most one room per phase and group is
// open. A closed room stays readable and refuses new messages.
//
// Phase start opens the rooms of a phase's groups (#1371), and it is the only
// place that creates groups, so every group has its room. A change that adds
// groups during a phase (#930) must open their rooms too: nothing opens a
// room on demand.
//
// Nothing here is cached: each request reads the room and its access, so a
// phase started by the deadline runner (#1105) closes the previous phase's
// chat for the very next request or signal.

const ROOM_COLUMNS = `
    r.id,
    r.session_id,
    r.phase_id,
    r.group_id,
    r.opened_at,
    r.closed_at
`;

// $1 phase id, $2 group id. The open room, if any.
export const OPEN_ROOM_SQL = `
    SELECT ${ROOM_COLUMNS}
    FROM chat_rooms AS r
    WHERE r.phase_id = $1
      AND r.group_id = $2
      AND r.closed_at IS NULL
`;

// $1 chat room id. The room, open or closed.
export const ROOM_BY_ID_SQL = `
    SELECT ${ROOM_COLUMNS}
    FROM chat_rooms AS r
    WHERE r.id = $1
`;

// $1 phase id. The phase's open rooms, one per group, by group.
export const PHASE_OPEN_ROOMS_SQL = `
    SELECT ${ROOM_COLUMNS}
    FROM chat_rooms AS r
    WHERE r.phase_id = $1
      AND r.closed_at IS NULL
    ORDER BY r.group_id, r.id
`;

// The room a group of a phase reads, first among the group's rooms aliased
// `r`: the open one, or else the latest closed one. LATEST_ROOM_SQL, the
// rooms of the teacher's APIs (SESSION_CHAT_ROOMS_SQL,
// helpers/teacher-activity-items.js) and the dashboard's message counts
// (PHASE_MESSAGE_COUNT_SQL, helpers/chat-helper.js) choose with this order,
// so the counts are those of the room the chat panel shows (#1421).
export const SHOWN_ROOM_ORDER_SQL = "(r.closed_at IS NULL) DESC, r.opened_at DESC, r.id DESC";

// $1 phase id, $2 group id. The open room, or else the latest closed one.
export const LATEST_ROOM_SQL = `
    SELECT ${ROOM_COLUMNS}
    FROM chat_rooms AS r
    WHERE r.phase_id = $1
      AND r.group_id = $2
    ORDER BY ${SHOWN_ROOM_ORDER_SQL}
    LIMIT 1
`;

// $1 phase id, $2 user id. The open room of the user's group in the phase.
export const PARTICIPANT_OPEN_ROOM_SQL = `
    SELECT ${ROOM_COLUMNS}
    FROM chat_rooms AS r
    INNER JOIN teamusers AS tu
        ON tu.tmid = r.group_id
    WHERE r.phase_id = $1
      AND tu.uid = $2
      AND r.closed_at IS NULL
    ORDER BY r.id
    LIMIT 1
`;

// $1 room id, $2 user id. The room with what its access rules read.
export const CHAT_ROOM_ACCESS_SQL = `
    SELECT ${ROOM_COLUMNS},
           s.creator,
           s.current_stage,
           s.status,
           st.chat,
           EXISTS (
               SELECT 1
               FROM teamusers AS tu
               WHERE tu.tmid = r.group_id
                 AND tu.uid = $2
           ) AS is_group_member
    FROM chat_rooms AS r
    INNER JOIN stages AS st
        ON st.id = r.phase_id
    INNER JOIN sessions AS s
        ON s.id = r.session_id
    WHERE r.id = $1
`;

function positiveIdOrNull(value) {
    const id = typeof value === "string" && /^[0-9]+$/u.test(value) ? Number(value) : value;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * A `chat_rooms` row with integer ids and a `closed` flag.
 * @param {Object} row
 * @returns {{ id: number, sessionId: number, phaseId: number,
 *     groupId: number, openedAt: Date, closedAt: Date|null,
 *     closed: boolean }}
 */
export function chatRoomOf(row) {
    return {
        id:        Number(row.id),
        sessionId: Number(row.session_id),
        phaseId:   Number(row.phase_id),
        groupId:   Number(row.group_id),
        openedAt:  row.opened_at ?? null,
        closedAt:  row.closed_at ?? null,
        closed:    row.closed_at != null,
    };
}

async function oneRoom(sql, params, query) {
    const rows = await query({ sql, dbcon: config.dbconnString, sqlParams: params });
    return rows.length > 0 ? chatRoomOf(rows[0]) : null;
}

/**
 * The open room of a phase and group, or null. Other modules use it to find
 * the room a phase's group writes in, such as the room id of a participant's
 * phase state (#1372) or of a hook context (#1376).
 *
 * @param {number|string} phaseId
 * @param {number|string} groupId
 * @param {{ query?: Function }} [dependencies] - Replaced in tests.
 * @returns {Promise<ReturnType<typeof chatRoomOf>|null>}
 */
export async function getOpenRoom(phaseId, groupId, { query = rpg2.execSQL } = {}) {
    const phase = positiveIdOrNull(phaseId);
    const group = positiveIdOrNull(groupId);
    if (phase === null || group === null) {
        return null;
    }
    return oneRoom(OPEN_ROOM_SQL, [phase, group], query);
}

/**
 * A room by its id, open or closed, or null. External services name rooms
 * by id (#1376): a Polyadic room is named after its chat room, and an
 * agent's message goes to the room its callback names.
 *
 * @param {number|string} chatRoomId
 * @param {{ query?: Function }} [dependencies]
 * @returns {Promise<ReturnType<typeof chatRoomOf>|null>}
 */
export async function getChatRoomById(chatRoomId, { query = rpg2.execSQL } = {}) {
    const id = positiveIdOrNull(chatRoomId);
    return id === null ? null : oneRoom(ROOM_BY_ID_SQL, [id], query);
}

/**
 * The open rooms of a phase, one per group, ordered by group: the rooms the
 * phase's room services work in (#1376), such as Polyadic's.
 *
 * @param {number|string} phaseId
 * @param {{ query?: Function }} [dependencies]
 * @returns {Promise<Array<ReturnType<typeof chatRoomOf>>>}
 */
export async function getPhaseOpenRooms(phaseId, { query = rpg2.execSQL } = {}) {
    const id = positiveIdOrNull(phaseId);
    if (id === null) {
        return [];
    }
    const rows = await query({ sql: PHASE_OPEN_ROOMS_SQL, dbcon: config.dbconnString, sqlParams: [id] });
    return rows.map(chatRoomOf);
}

/**
 * The room a phase's group reads: the open one, or else the latest closed
 * one; null when the group never had a room in the phase.
 *
 * @param {number|string} phaseId
 * @param {number|string} groupId
 * @param {{ query?: Function }} [dependencies]
 * @returns {Promise<ReturnType<typeof chatRoomOf>|null>}
 */
export async function getLatestRoom(phaseId, groupId, { query = rpg2.execSQL } = {}) {
    const phase = positiveIdOrNull(phaseId);
    const group = positiveIdOrNull(groupId);
    if (phase === null || group === null) {
        return null;
    }
    return oneRoom(LATEST_ROOM_SQL, [phase, group], query);
}

/**
 * The open room of the participant's group in a phase, or null. For the
 * participant's phase state (#1372).
 *
 * @param {number|string} phaseId
 * @param {number|string} userId
 * @param {{ query?: Function }} [dependencies]
 * @returns {Promise<ReturnType<typeof chatRoomOf>|null>}
 */
export async function getParticipantOpenRoom(phaseId, userId, { query = rpg2.execSQL } = {}) {
    const phase = positiveIdOrNull(phaseId);
    const user = positiveIdOrNull(userId);
    if (phase === null || user === null) {
        return null;
    }
    return oneRoom(PARTICIPANT_OPEN_ROOM_SQL, [phase, user], query);
}

/**
 * The access of a user to a room.
 *
 * - `canRead`: a member of the room's group (role `A`) or the activity's
 *   teacher (role `P`, the session's creator).
 * - `canPost`: `canRead`, the room is open, and its phase accepts messages:
 *   the phase has chat, is the session's current phase and the session is
 *   in progress.
 *
 * @param {{ chatRoomId: number|string, userId: number|string,
 *     role: string }} request
 * @param {{ query?: Function }} [dependencies]
 * @returns {Promise<{ room: ReturnType<typeof chatRoomOf>,
 *     chatRoomId: number, phaseId: number, sessionId: number,
 *     groupId: number, canRead: boolean, canPost: boolean }|null>} null for
 *     an unknown room.
 */
export async function resolveChatRoomAccess(
    { chatRoomId, userId, role },
    { query = rpg2.execSQL } = {}
) {
    const roomId = positiveIdOrNull(chatRoomId);
    if (roomId === null) {
        return null;
    }
    const rows = await query({
        sql:       CHAT_ROOM_ACCESS_SQL,
        dbcon:     config.dbconnString,
        sqlParams: [roomId, Number(userId)],
    });
    if (rows.length === 0) {
        return null;
    }

    const row = rows[0];
    const room = chatRoomOf(row);
    const { canRead, canPost } = chatAccessOf(row, { userId, role });
    return {
        room,
        chatRoomId: room.id,
        phaseId:    room.phaseId,
        sessionId:  room.sessionId,
        groupId:    room.groupId,
        canRead,
        canPost:    canPost && !room.closed,
    };
}

/**
 * The room a writer may post in right now, named by its id (`chatRoomId`).
 * The composing signal handlers use it: a signal is accepted only where a
 * message would be.
 *
 * @param {{ chatRoomId: number, userId: number, role: string }} request
 * @param {{ query?: Function }} [dependencies]
 * @returns {Promise<{ room: ReturnType<typeof chatRoomOf>,
 *     chatRoomId: number, phaseId: number, sessionId: number,
 *     groupId: number, canPost: true }|null>}
 */
export async function resolveOpenChatRoomContext(request, dependencies = {}) {
    if (request?.chatRoomId == null) {
        return null;
    }
    const access = await resolveChatRoomAccess(request, dependencies);
    return access?.canPost === true ? access : null;
}
