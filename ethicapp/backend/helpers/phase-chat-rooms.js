/**
 * The chat rooms a phase opens when it starts (#1371, epic #1364): one
 * `chat_rooms` row (V56) per group of the phase, always, whatever the item
 * types and whether or not the phase shows the chat (roadmap #1294, decision
 * of 2026-12-19: chat visibility is a phase setting, `stages.chat`, and the
 * room exists either way). A phase without groups, an individual one or a
 * team phase no student had joined, opens no room.
 *
 * The rooms are inserted with one statement, on the client of the transaction
 * that starts the phase, after its groups.
 *
 * A phase restart (helpers/phase-restart-helper.js, epic #1414) closes the
 * phase's open rooms (`closed_at`) and opens a new one for each group of the
 * phase (reopenChatRooms()): the groups are kept, and the unique index of V56
 * allows one open room per phase and group, so the old ones are closed first.
 * A closed room keeps its messages.
 */

// $1 session id, $2 phase id, $3 the phase's group ids (teams), in their order.
export const OPEN_CHAT_ROOMS_SQL = `
    INSERT INTO chat_rooms (session_id, phase_id, group_id)
    SELECT $1, $2, room.group_id
    FROM unnest($3::integer[]) WITH ORDINALITY AS room (group_id, position)
    ORDER BY room.position
`;

/**
 * Opens one room per group of phase `phaseId` and resolves to how many it
 * opened.
 *
 * @param {{ query: Function }} client
 * @param {{ sessionId: number, phaseId: number, groupIds: number[] }} request
 * @returns {Promise<number>}
 */
export async function openChatRooms(client, { sessionId, phaseId, groupIds }) {
    if (groupIds.length === 0) {
        return 0;
    }
    await client.query(OPEN_CHAT_ROOMS_SQL, [sessionId, phaseId, groupIds]);
    return groupIds.length;
}

// $1 phase id. Closes the phase's open rooms, with the database's now(), and
// returns them.
export const CLOSE_OPEN_CHAT_ROOMS_SQL = `
    UPDATE chat_rooms
    SET closed_at = now()
    WHERE phase_id = $1
      AND closed_at IS NULL
    RETURNING id, group_id
`;

// $1 phase id. The phase's groups (teams), in the order phase start inserted
// them.
export const PHASE_GROUP_IDS_SQL = `
    SELECT id
    FROM teams
    WHERE stageid = $1
    ORDER BY id
`;

/**
 * Closes the open rooms of phase `phaseId` and opens one new room for each of
 * its groups, as phase start does. A phase without groups closes and opens
 * nothing.
 *
 * @param {{ query: Function }} client
 * @param {{ sessionId: number, phaseId: number }} request
 * @returns {Promise<{ closedRoomIds: number[], groupIds: number[] }>} The ids
 *     of the rooms it closed, in id order, and the groups it opened a room
 *     for.
 */
export async function reopenChatRooms(client, { sessionId, phaseId }) {
    const closed = await client.query(CLOSE_OPEN_CHAT_ROOMS_SQL, [phaseId]);
    const closedRoomIds = closed.rows
        .map(row => Number(row.id))
        .sort((left, right) => left - right);
    const groups = await client.query(PHASE_GROUP_IDS_SQL, [phaseId]);
    const groupIds = groups.rows.map(row => Number(row.id));
    await openChatRooms(client, { sessionId, phaseId, groupIds });
    return { closedRoomIds, groupIds };
}
