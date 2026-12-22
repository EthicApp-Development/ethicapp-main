// The chat rooms the registry's callback tests name (#1376). A Polyadic room
// is named after its chat room (`ethicapp-r<chatRoomId>`), and the registry
// reads the room's session, phase and group from `chat_rooms`; these rows
// stand in for that table. Each id spells its session, phase and group, so a
// test reads which room it names: 1023 is session 10, phase 2, group 3.

const ROOMS = [
    [1023, 10, 2, 3],
    [1028, 10, 2, 8],
    [1093, 10, 9, 3],
    [1123, 11, 2, 3],
    [7723, 77, 2, 3],
    [102301, 10, 2, 301],
    [102302, 10, 2, 302],
    [109301, 10, 9, 301],
];

export const TEST_CHAT_ROOMS = Object.freeze(new Map(ROOMS.map(([id, session, phase, group]) =>
    [id, Object.freeze({ id, session_id: session, phase_id: phase, group_id: group, closed_at: null })])));

/** The Polyadic room name of a test chat room. */
export function roomName(chatRoomId) {
    return `ethicapp-r${chatRoomId}`;
}

/**
 * A `loadReferences` for the registry's `callbackDestinationLookups`
 * (helpers/callback-destination.js): the rows of TEST_CHAT_ROOMS, plus
 * `extraRooms`, and no item instances or responses unless given.
 */
export function testReferenceLoader({ extraRooms = [], itemInstances = [], responses = [] } = {}) {
    const rooms = new Map(TEST_CHAT_ROOMS);
    for (const room of extraRooms) {
        rooms.set(room.id, room);
    }
    const byId = rows => new Map(rows.map(row => [row.id, row]));
    const items = byId(itemInstances);
    const answers = byId(responses);
    return Object.freeze({
        loadChatRoom:     async id => rooms.get(id) ?? null,
        loadItemInstance: async id => items.get(id) ?? null,
        loadResponse:     async id => answers.get(id) ?? null,
    });
}
