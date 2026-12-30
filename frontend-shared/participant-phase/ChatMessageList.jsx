import { useMemo } from 'react';
import RichText from '../rich-text/RichText.jsx';
import AtsFeedbackBubble from './AtsFeedbackBubble.jsx';
import { formatMessageTime, messageDepth, resolveDisplayName, summarizeMessageForReply } from './chatMessageView.js';

const MARKDOWN = 'text/markdown';

// A message's content: an external agent's Markdown as the app renders a
// teacher's texts, anything else, a participant's or the teacher's message
// included, as plain text (decision I of epic #1364).
function MessageContent({ message }) {
  if (message.contentType === MARKDOWN) {
    return <RichText className="mb-0" text={message.content} contentType={MARKDOWN} />;
  }
  return message.content;
}

/**
 * The messages of the group's chat (#1560, moved from the student app's
 * PhaseChatOverlay.jsx): each with its author and time, the message it
 * answers, nested up to three levels, and "Responder" while the chat takes
 * messages. It keeps no state and calls no API: the student app's overlay
 * loads, sends and frames it, and the design editor's participant preview
 * passes sample messages.
 *
 * @param {object} props
 * @param {Array<object>} props.messages The messages, in order (chatMessageView.js).
 * @param {Record<number, object>} props.participantsByUserId The group's members.
 * @param {boolean} props.isAnonymous The phase is anonymous: members show their masks.
 * @param {number|string|null} props.userId The participant, whose messages are "Tú".
 * @param {boolean} [props.readOnly] No "Responder".
 * @param {(messageId: number) => void} [props.onReply]
 * @param {(key: string, params?: object) => string} props.t
 */
export default function ChatMessageList({
  messages,
  participantsByUserId,
  isAnonymous,
  userId,
  readOnly = false,
  onReply,
  t
}) {
  const messagesById = useMemo(() => messages.reduce((acc, message) => {
    acc[message.id] = message;
    return acc;
  }, {}), [messages]);

  return messages.map((message) => {
    const depth = messageDepth(message, messagesById);
    const replyTarget = Number.isInteger(message.parentId) ? messagesById[message.parentId] ?? null : null;
    const isOwnMessage = message.authorId === Number(userId);
    const isExternalAgent = message.authorRole === 'external_service';
    const messageTime = formatMessageTime(message.createdAt);

    return (
      <div key={message.id} className={`mb-2 d-flex flex-column ${isOwnMessage ? 'align-items-end' : 'align-items-start'}`} style={{ marginLeft: `${depth * 12}px` }}>
        <small className="text-muted d-block">
          {isOwnMessage ? t('sessionDetail.chatYouAuthor') : resolveDisplayName(message, participantsByUserId, isAnonymous, t)}
          {messageTime ? <span className="ms-1">{messageTime}</span> : null}
        </small>
        {replyTarget ? (
          <div className={`small text-muted mb-1 px-2 ${isOwnMessage ? 'border-end pe-2 text-end' : 'border-start ps-2 text-start'}`}>
            -&gt; {summarizeMessageForReply(replyTarget)}
          </div>
        ) : null}
        <div
          className="rounded px-2 py-1 text-dark border shadow-sm"
          style={{ maxWidth: '85%', backgroundColor: isOwnMessage ? '#deffcf' : isExternalAgent ? '#fdf6c3' : '#ffffff' }}
        >
          {message.atsFeedback
            ? <AtsFeedbackBubble feedback={message.atsFeedback} t={t} />
            : <MessageContent message={message} />}
        </div>
        {!readOnly ? (
          <button
            type="button"
            className="btn btn-link btn-sm p-0 mt-1 text-decoration-none"
            onClick={() => onReply?.(message.id)}
          >
            {t('sessionDetail.chatReply')}
          </button>
        ) : null}
      </div>
    );
  });
}
