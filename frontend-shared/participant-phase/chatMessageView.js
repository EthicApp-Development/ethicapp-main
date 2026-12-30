/**
 * How the group's chat shows its messages (#1560, moved from the student
 * app's PhaseChatOverlay.jsx): who wrote each one, at what time, what a
 * reply answers and how deep it is nested. The messages are those of the
 * student app's utils/chatRoomMessages.js (`{ id, authorId, authorRole,
 * authorName, content, contentType, createdAt, parentId, atsFeedback }`).
 * Every function here is pure.
 */

/**
 * The name a message shows: an external agent's own name, the teacher, the
 * participant's mask in an anonymous phase, else their name.
 *
 * @param {object} message
 * @param {Record<number, object>} participantsByUserId The group's members
 *     (`{ user_id, firstname, lastname, name, anon_mask }`) by user id.
 * @param {boolean} isAnonymous The phase is anonymous.
 * @param {(key: string) => string} t
 * @returns {string}
 */
export function resolveDisplayName(message, participantsByUserId, isAnonymous, t) {
  if (message.authorRole === 'external_service') {
    return message.authorName || t('sessionDetail.chatExternalAgentAuthor');
  }

  if (message.authorRole === 'P') {
    return t('sessionDetail.chatTeacherAuthor');
  }

  const participant = participantsByUserId[Number(message.authorId)] ?? null;

  if (isAnonymous) {
    if (participant?.anon_mask) {
      return participant.anon_mask;
    }

    return t('sessionDetail.chatAnonymousAuthor');
  }

  if (participant) {
    const firstName = typeof participant.firstname === 'string' ? participant.firstname.trim() : '';
    const lastName = typeof participant.lastname === 'string' ? participant.lastname.trim() : '';
    const fullName = `${firstName} ${lastName}`.trim();

    if (fullName.length > 0) {
      return fullName;
    }

    if (typeof participant.name === 'string' && participant.name.trim().length > 0) {
      return participant.name.trim();
    }
  }

  return t('sessionDetail.chatPeerAuthor');
}

/** The hour and minute of a message's ISO time, in 24 hours, or ''. */
export function formatMessageTime(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return '';
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

/** The line that names the message a reply answers. */
export function summarizeMessageForReply(message) {
  if (message?.atsFeedback?.summary && typeof message.atsFeedback.summary === 'string') {
    return message.atsFeedback.summary.trim();
  }

  if (message?.atsFeedback?.title && typeof message.atsFeedback.title === 'string') {
    return message.atsFeedback.title.trim();
  }

  return typeof message?.content === 'string' ? message.content : '';
}

/**
 * How many replies deep a message is, up to 3, following `parentId` through
 * `messagesById`; a loop or a missing parent stops the count.
 *
 * @param {object} message
 * @param {Record<number, object>} messagesById
 * @returns {number}
 */
export function messageDepth(message, messagesById) {
  const visited = new Set();
  let current = message;
  let depth = 0;

  while (Number.isInteger(current?.parentId) && !visited.has(current.parentId)) {
    visited.add(current.parentId);
    const parent = messagesById[current.parentId];
    if (!parent) {
      break;
    }

    depth += 1;
    current = parent;
  }

  return Math.min(depth, 3);
}

/**
 * The group's members by user id, from a phase's `groupParticipants`
 * (`{ user_id, ... }`); entries without a positive user id are left out.
 *
 * @param {Array<object>|null|undefined} participants
 * @returns {Record<number, object>}
 */
export function participantsByUserIdOf(participants) {
  return (Array.isArray(participants) ? participants : []).reduce((acc, participant) => {
    const participantUserId = Number(participant?.user_id);
    if (!Number.isInteger(participantUserId) || participantUserId <= 0) {
      return acc;
    }

    acc[participantUserId] = participant;
    return acc;
  }, {});
}
