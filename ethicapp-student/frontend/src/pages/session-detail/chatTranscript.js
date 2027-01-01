/**
 * When the student's chat in a phase loads its room's transcript
 * (components/session-detail/phases/PhaseChatOverlay.jsx,
 * hooks/useChatTranscript.js): on each opening of the chat, on a change of
 * room and on each refresh the room's socket events ask for (the room's
 * `chatRefreshToken`). The load's key names all three, so the chat shows
 * "loading" until the answer to the current key arrives, derived while
 * rendering. Every function here is pure.
 */

function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Whether the chat has a room to read and write. */
export function hasChatRoom(chatRoomId) {
  return positiveId(chatRoomId) !== null;
}

/**
 * The key of the load the chat needs now, or null while it is closed or has
 * no room.
 * @param {{ isOpen: boolean, chatRoomId: unknown, chatRefreshToken?: unknown, openCount: number }} options
 *     `openCount` counts the openings of the chat, so that each opening loads.
 * @returns {string|null}
 */
export function chatTranscriptLoadKey({ isOpen, chatRoomId, chatRefreshToken, openCount }) {
  if (!isOpen || !hasChatRoom(chatRoomId)) {
    return null;
  }

  return `${openCount}:${Number(chatRoomId)}:${chatRefreshToken || 0}`;
}

/**
 * The messages the chat lists: those with content.
 * @param {Array<{ content: string }>} messages - chatRoomMessages()'s messages.
 * @returns {Array<object>}
 */
export function visibleChatMessages(messages) {
  return messages.filter((message) => message.content.length > 0);
}
