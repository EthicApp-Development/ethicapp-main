import { chatMessageAuthorName } from './chatMessageAuthor.js';

/**
 * The messages of a group's chat room as the student's chat shows them
 * (#1377, epic #1364), from GET /chat_rooms/:id/messages, whose
 * `chat_messages` rows carry `{ id, uid, author_role, author_name,
 * external_service_id, content, content_type, stime, parent_id,
 * item_instance_id }`.
 *
 * People write plain text (decision I of epic #1364): a participant's or the
 * teacher's message is shown as plain text whatever its row says, and only
 * an external agent's `text/markdown` message is rendered as Markdown, as
 * the app renders a teacher's texts. Every function here is pure.
 */

export const PLAIN_TEXT = 'text/plain';
export const MARKDOWN = 'text/markdown';

// What the person sends: their messages are always plain text.
export const HUMAN_MESSAGE_CONTENT_TYPE = PLAIN_TEXT;

const ATS_FEEDBACK_PREFIX = 'ATS_FEEDBACK_V1:';

function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** The tutor's structured feedback a message carries, or null. */
export function parseAtsFeedbackPayload(content) {
  if (typeof content !== 'string' || !content.startsWith(ATS_FEEDBACK_PREFIX)) {
    return null;
  }

  const rawPayload = content.slice(ATS_FEEDBACK_PREFIX.length).trim();
  if (!rawPayload) {
    return null;
  }

  try {
    const parsedPayload = JSON.parse(rawPayload);
    return parsedPayload && typeof parsedPayload === 'object' ? parsedPayload : null;
  } catch {
    return null;
  }
}

/**
 * How a message's content is rendered: `text/markdown` only for an external
 * agent's message that says so, `text/plain` for anything else.
 * @param {{ authorRole: string, contentType?: string }} message
 * @returns {'text/plain'|'text/markdown'}
 */
export function renderedContentType({ authorRole, contentType }) {
  return authorRole === 'external_service' && contentType === MARKDOWN ? MARKDOWN : PLAIN_TEXT;
}

/**
 * A `chat_messages` row of the room route as the chat shows it. A row
 * without a positive id is dropped (null): it cannot be told apart from the
 * next load, nor replied to.
 * @param {object} row
 * @returns {{ id: number, authorId: number|null, authorName: string,
 *     authorRole: string, externalServiceId: string, content: string,
 *     contentType: string, atsFeedback: object|null, createdAt: string,
 *     parentId: number|null }|null}
 */
export function normalizeChatMessage(row) {
  const id = positiveId(row?.id);
  if (id === null) {
    return null;
  }

  const authorRole = typeof row.author_role === 'string' ? row.author_role : '';
  const content = typeof row.content === 'string' ? row.content.trim() : '';
  const message = {
    id,
    authorId: positiveId(row.uid),
    authorName: chatMessageAuthorName(row, authorRole),
    authorRole,
    externalServiceId: typeof row.external_service_id === 'string' ? row.external_service_id : '',
    content,
    contentType: PLAIN_TEXT,
    // Only an external service's message may carry the tutor's feedback; a
    // person who types the prefix gets a plain message.
    atsFeedback: authorRole === 'external_service' ? parseAtsFeedbackPayload(content) : null,
    createdAt: typeof row.stime === 'string' ? row.stime : '',
    parentId: positiveId(row.parent_id)
  };
  message.contentType = renderedContentType({ authorRole, contentType: row.content_type });
  return message;
}

/**
 * The messages of a room route answer, oldest first as the server sends
 * them, without rows that cannot be shown.
 * @param {{ chat_messages?: Array<object> }|null|undefined} data
 */
export function chatRoomMessages(data) {
  const rows = Array.isArray(data?.chat_messages) ? data.chat_messages : [];
  return rows.map(normalizeChatMessage).filter(Boolean);
}

/**
 * The body of POST /chat_rooms/:id/messages: the trimmed content, as plain
 * text, and the message it replies to, if any.
 * @param {string} content
 * @param {number|null} [parentId]
 */
export function chatMessageRequest(content, parentId = null) {
  return {
    content: typeof content === 'string' ? content.trim() : '',
    content_type: HUMAN_MESSAGE_CONTENT_TYPE,
    parent_id: positiveId(parentId)
  };
}

// The room route's refusal of a message that is not plain text, with a
// message localized by the server (es_CL or en_US).
export const UNSUPPORTED_CONTENT_TYPE = 'UNSUPPORTED_CONTENT_TYPE';

/**
 * What the chat says when a message could not be sent: the server's own
 * localized message for UNSUPPORTED_CONTENT_TYPE, which the app never
 * expects since it sends plain text only; the app's message otherwise.
 * @param {unknown} error - The rejection of the POST.
 * @param {(key: string) => string} t
 * @returns {string}
 */
export function chatSendErrorMessage(error, t) {
  const data = error?.response?.data;
  if (data?.code === UNSUPPORTED_CONTENT_TYPE && typeof data.error === 'string' && data.error.trim()) {
    return data.error.trim();
  }
  return t('sessionDetail.chatSendError');
}
