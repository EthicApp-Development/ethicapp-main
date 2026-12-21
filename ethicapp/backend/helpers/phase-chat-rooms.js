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
