/**
 * The `onChatMessage` events of the student socket (#1373, #1377): the
 * group's room has a new message, `{ chatRoomId }`. The chat of that room
 * reloads its transcript when it is open; an event is matched by its room,
 * never by a question. Every function here is pure.
 */

function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The page's chat refresh tokens by room id with the room of `payload`
 * counted once more, or the same map for an event that names no room.
 * @param {Record<number, number>} tokensByRoomId
 * @param {{ chatRoomId?: number }|null|undefined} payload
 * @returns {Record<number, number>}
 */
export function withChatRoomRefresh(tokensByRoomId, payload) {
  const chatRoomId = positiveId(payload?.chatRoomId);
  if (chatRoomId === null) {
    return tokensByRoomId;
  }
  return { ...tokensByRoomId, [chatRoomId]: (tokensByRoomId[chatRoomId] ?? 0) + 1 };
}
