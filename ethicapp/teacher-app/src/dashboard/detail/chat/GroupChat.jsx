import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { createComposingSignal } from '@ethicapp/teacher-helpers/composing-signal.js';
import { rendersAsMarkdown } from '@ethicapp/teacher-helpers/group-chat-messages.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { useTeacherRealtime } from '../../../realtime/hooks.js';
import { CONNECTION_STATUS } from '../../../realtime/teacherRealtime.js';

// How deep a reply is indented, at most, and by how much per level.
const MAX_REPLY_DEPTH = 3;
const REPLY_INDENT_PX = 12;

function pad(number) {
  return String(number).padStart(2, '0');
}

// A message's time, "HH:mm" in the browser's zone, or '' without one.
function messageTime(stime) {
  const date = stime ? new Date(stime) : null;
  return date && !Number.isNaN(date.getTime()) ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : '';
}

function messageById(messages, id) {
  const wanted = Number(id);
  return Number.isInteger(wanted) ? messages.find((message) => Number(message.id) === wanted) ?? null : null;
}

// How many replies up the message's thread goes, up to MAX_REPLY_DEPTH.
function replyDepth(messages, message) {
  const visited = new Set();
  let current = message;
  let depth = 0;
  while (Number.isInteger(current?.parentId) && !visited.has(current.parentId)) {
    visited.add(current.parentId);
    const parent = messageById(messages, current.parentId);
    if (!parent) {
      break;
    }
    depth += 1;
    current = parent;
  }
  return Math.min(depth, MAX_REPLY_DEPTH);
}

// The teacher's composing signal (epic #601, #1200): the group's
// participants see that the teacher is writing. The timing lives in the
// helper; the teacher's interface shows no indicator.
function useComposingSignal({ chatRoomId, live }) {
  const realtime = useTeacherRealtime();
  const signalRef = useRef(null);
  const channel = useMemo(() => ({
    isConnected: () => realtime.getConnectionState().status === CONNECTION_STATUS.CONNECTED,
    emit: (eventName, payload) => realtime.emitIfConnected(eventName, payload)
  }), [realtime]);

  useEffect(() => {
    const signal = createComposingSignal();
    signalRef.current = signal;
    return () => {
      signal.dispose();
      signalRef.current = null;
    };
  }, []);

  useEffect(() => {
    signalRef.current?.update({ channel, chatRoomId, enabled: live === true });
  }, [channel, chatRoomId, live]);

  return signalRef;
}

/**
 * A group's chat in the response detail panel (#1531), the port of the
 * AngularJS `teacher-group-chat`: the transcript, the replies and, while the
 * teacher can write, the composer. An AI agent's Markdown message renders as
 * Markdown; every other message is plain text (decision I of #1364).
 * @param {{
 *   messages: Array<object>,
 *   loading: boolean,
 *   sending: boolean,
 *   error: string|null,
 *   live: boolean,
 *   chatRoomId: number|null,
 *   onSend: (content: string, parentId: number|null) => Promise<boolean>,
 *   authorName: (message: object) => string,
 *   isOwnMessage: (message: object) => boolean
 * }} props - `messages` as normalizeChatMessage reads them; `live`, whether
 *     the teacher can write; `chatRoomId`, where the composing signal goes;
 *     `onSend` resolves to whether the message went out, and the draft is
 *     kept otherwise.
 */
export default function GroupChat({
  messages,
  loading,
  sending,
  error,
  live,
  chatRoomId,
  onSend,
  authorName,
  isOwnMessage
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const [replyToId, setReplyToId] = useState(null);
  const transcriptRef = useRef(null);
  const composing = useComposingSignal({ chatRoomId, live });
  const replyTarget = live ? messageById(messages, replyToId) : null;
  const lastId = messages.at(-1)?.id ?? null;

  // The newest message stays in view.
  useLayoutEffect(() => {
    const transcript = transcriptRef.current;
    if (transcript) {
      transcript.scrollTop = transcript.scrollHeight;
    }
  }, [messages.length, lastId]);

  async function send() {
    const content = draft.trim();
    if (!content || !live || sending) {
      return;
    }
    composing.current?.stop();
    if (await onSend(content, replyTarget ? Number(replyTarget.id) : null)) {
      setDraft('');
      setReplyToId(null);
    }
  }

  return (
    <div className="group-chat">
      {loading && <p className="text-body-secondary group-chat-empty">{t('loading')}</p>}
      {!loading && messages.length === 0 && <p className="text-body-secondary group-chat-empty">{t('no_response')}</p>}
      {messages.length > 0 && (
        <div className="group-chat-transcript" ref={transcriptRef}>
          {messages.map((message) => {
            const own = isOwnMessage(message);
            const agent = message.authorRole === 'external_service';
            const parent = Number.isInteger(message.parentId) ? messageById(messages, message.parentId) : null;
            const indent = `${replyDepth(messages, message) * REPLY_INDENT_PX}px`;
            return (
              <div
                key={message.id}
                className={`group-chat-message ${own ? 'group-chat-message-own' : 'group-chat-message-peer'}`}
                style={own ? { marginRight: indent } : { marginLeft: indent }}
              >
                <small className="text-body-secondary group-chat-message-meta">
                  {[authorName(message), messageTime(message.stime)].filter(Boolean).join(' · ')}
                </small>
                {parent && (
                  <div className="group-chat-reply-context">
                    <strong>{authorName(parent)}</strong>{`: ${parent.content}`}
                  </div>
                )}
                <div className={`group-chat-bubble ${own ? 'group-chat-bubble-own' : agent ? 'group-chat-bubble-agent' : 'group-chat-bubble-peer'}`}>
                  {rendersAsMarkdown(message)
                    ? <RichText text={message.content} contentType={message.contentType} />
                    : <span>{message.content}</span>}
                </div>
                {live && (
                  <button type="button" className="btn btn-link btn-sm group-chat-reply-button" onClick={() => setReplyToId(Number(message.id))}>
                    {t('teacher_group_chat_reply_label')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {error && <div className="alert alert-danger group-chat-error" role="alert">{error}</div>}
      {live ? (
        <div className="group-chat-composer">
          {replyTarget && (
            <div className="group-chat-reply-preview">
              <div>
                {`${t('teacher_group_chat_replying_to_label')} `}
                <strong>{authorName(replyTarget)}</strong>
                <button type="button" className="btn btn-link btn-sm group-chat-reply-button float-end" onClick={() => setReplyToId(null)}>
                  {t('teacher_group_chat_cancel_reply_label')}
                </button>
              </div>
              <span className="group-chat-reply-preview-content">{replyTarget.content}</span>
            </div>
          )}
          <div className="input-group">
            <input
              type="text"
              className="form-control"
              value={draft}
              placeholder={t('teacher_group_chat_placeholder')}
              aria-label={t('teacher_group_chat_placeholder')}
              readOnly={sending}
              onChange={(event) => {
                setDraft(event.target.value);
                composing.current?.edited();
              }}
              onBlur={() => composing.current?.stop()}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              }}
            />
            <button type="button" className="btn btn-outline-success" disabled={sending || !draft.trim()} onClick={send}>
              {t('send')}
            </button>
          </div>
        </div>
      ) : (
        <p className="text-body-secondary small group-chat-read-only">{t('teacher_group_chat_readonly_hint')}</p>
      )}
    </div>
  );
}
