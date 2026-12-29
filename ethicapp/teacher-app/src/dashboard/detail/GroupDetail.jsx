import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  SPLIT_KEYBOARD_STEP,
  clampSplitHeight,
  groupMemberRows,
  groupValueDigest,
  unreadMessageCount
} from '@ethicapp/teacher-helpers/response-detail.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import GroupChat from './chat/GroupChat.jsx';
import { useGroupChat } from './chat/useGroupChat.js';
import {
  DETAIL_TABS,
  chatAuthorName,
  descriptorChatRoomId,
  isTeacherMessage,
  rowAnswer
} from './detailData.js';
import ItemDetailList from './itemDetails/ItemDetailList.jsx';

// The splitter between the answers and the chat: dragged with the pointer,
// or moved with the arrow keys (helpers/response-detail.js).
function useSplitter({ groupRef, answersRef, splitterRef }) {
  const [answersHeight, setAnswersHeight] = useState(null);
  const [ratio, setRatio] = useState(50);
  const stopDrag = useRef(null);

  useEffect(() => () => stopDrag.current?.(), []);

  const available = () => (groupRef.current?.clientHeight || 0) - (splitterRef.current?.offsetHeight || 0);
  const currentHeight = () => answersHeight ?? answersRef.current?.offsetHeight ?? 0;
  const move = (height, total) => {
    const clamped = clampSplitHeight(height, total);
    if (clamped !== null) {
      setAnswersHeight(clamped);
      setRatio(Math.round((100 * clamped) / total));
    }
  };

  return {
    answersHeight,
    ratio,
    onPointerDown(event) {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      stopDrag.current?.();
      const startY = event.clientY;
      const startHeight = currentHeight();
      const total = available();
      const onMove = (moveEvent) => move(startHeight + moveEvent.clientY - startY, total);
      const onUp = () => stopDrag.current?.();
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      stopDrag.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        stopDrag.current = null;
      };
    },
    onKeyDown(event) {
      const step = { ArrowUp: -SPLIT_KEYBOARD_STEP, ArrowDown: SPLIT_KEYBOARD_STEP }[event.key];
      if (step) {
        event.preventDefault();
        move(currentHeight() + step, available());
      }
    }
  };
}

/**
 * A group's answers and chat in a phase, in the response detail panel
 * (#1531), the port of the AngularJS `group-response-detail`: each item with
 * every member's answer, then the group's chat.
 *
 * - With `useTabs`, the answers and the chat are the tabs Respuestas and
 *   Chat: it opens on `initialTab`, the Chat tab counts the messages that
 *   arrived since it was last shown (the teacher's own aside), and a
 *   one-line digest of the group's values sits above the transcript.
 *   Without it, the answers sit above the chat, with a splitter.
 * - The answers are the members' rows of the live table, so they follow the
 *   table; the members are named as the table names them, by letter while
 *   names are hidden, in the chat too. The teacher and the AI agents keep
 *   their labels.
 * - A phase without chat shows the answers only.
 *
 * The panel mounts one per group, so each group subscribes to its own chat.
 * @param {{
 *   phase: object,
 *   rows: Array<object>,
 *   groupRow: object,
 *   chatPhase: boolean,
 *   live: boolean,
 *   useTabs: boolean,
 *   initialTab: 'answers'|'chat',
 *   namesHidden: boolean,
 *   api: object
 * }} props - `phase` is the started phase's data; `rows` its rows as the
 *     table shows them (useHiddenNames().displayRows); `groupRow` the
 *     group's summary row among them; `chatPhase` whether the phase has a
 *     chat and `live` whether the teacher can write in it.
 */
export default function GroupDetail({ phase, rows, groupRow, chatPhase, live, useTabs, initialTab, namesHidden, api }) {
  const { t } = useTranslation();
  const baseId = useId();
  const groupRef = useRef(null);
  const answersRef = useRef(null);
  const splitterRef = useRef(null);
  const splitter = useSplitter({ groupRef, answersRef, splitterRef });
  const [activeTab, setActiveTab] = useState(initialTab === DETAIL_TABS.CHAT ? DETAIL_TABS.CHAT : DETAIL_TABS.ANSWERS);
  const items = phase.items;

  const members = useMemo(
    () => groupMemberRows({ state: rows }, { groupId: groupRow.groupId, groupNumber: groupRow.groupNumber }),
    [rows, groupRow.groupId, groupRow.groupNumber]
  );
  const memberNames = useMemo(
    () => new Map(members.map((member) => [Number(member.userId), member.userName])),
    [members]
  );
  const digest = useMemo(() => groupValueDigest(members, items), [members, items]);

  const chat = useGroupChat({
    api,
    groupId: groupRow.groupId,
    phaseId: phase.descriptor.id,
    descriptorRoomId: descriptorChatRoomId(phase.descriptor, groupRow.groupId),
    live,
    enabled: chatPhase
  });

  const tabs = chatPhase && useTabs;
  const chatVisible = chatPhase && (!tabs || activeTab === DETAIL_TABS.CHAT);

  // The messages the chat has shown, and the transcript it opened with; the
  // Chat tab counts the others. Kept as the render finds them, so the count
  // never shows a message that is in view.
  const [seen, setSeen] = useState({ ids: new Set(), transcript: false });
  const markTranscript = chat.loaded && !seen.transcript;
  if ((chatVisible || markTranscript) && chat.messages.some((message) => !seen.ids.has(message.id))) {
    setSeen({
      ids: new Set([...seen.ids, ...chat.messages.map((message) => message.id)]),
      transcript: seen.transcript || chat.loaded
    });
  } else if (markTranscript) {
    setSeen({ ...seen, transcript: true });
  }
  const unread = chatVisible ? 0 : unreadMessageCount(chat.messages, seen.ids, isTeacherMessage);

  const teacherLabel = t('teacher_chat_author_label');
  const authorName = (message) => chatAuthorName(message, { namesHidden, memberNames, teacherLabel, translate: t });
  const chatError = (chat.loadFailed && t('response_detail_chat_load_error')) ||
    (chat.sendFailed && t('response_detail_chat_send_error')) || null;

  const tabId = (tab) => `${baseId}-tab-${tab}`;
  const partId = (tab) => `${baseId}-part-${tab}`;
  const partProps = (tab) => (tabs
    ? { id: partId(tab), role: 'tabpanel', 'aria-labelledby': tabId(tab), hidden: activeTab !== tab }
    : { id: partId(tab) });

  const answers = (
    <section
      ref={answersRef}
      className="response-detail-part response-detail-answers"
      style={!tabs && chatPhase && splitter.answersHeight !== null ? { flex: `0 1 ${splitter.answersHeight}px` } : undefined}
      {...partProps(DETAIL_TABS.ANSWERS)}
    >
      {!tabs && <h4 className="response-detail-part-title">{t('responses_title_text')}</h4>}
      <ItemDetailList items={items} answersOf={(item) => members.map((member) => rowAnswer(member, item))} named />
    </section>
  );

  if (!chatPhase) {
    return <div className="response-detail-group response-detail-group-answers-only">{answers}</div>;
  }

  return (
    <div ref={groupRef} className={`response-detail-group ${tabs ? 'response-detail-group-tabs' : 'response-detail-group-split'}`}>
      {tabs && (
        <ul className="nav nav-tabs response-detail-tabs" role="tablist">
          {[DETAIL_TABS.ANSWERS, DETAIL_TABS.CHAT].map((tab) => (
            <li className="nav-item" role="presentation" key={tab}>
              <button
                type="button"
                role="tab"
                id={tabId(tab)}
                className={`nav-link${activeTab === tab ? ' active' : ''}`}
                aria-selected={activeTab === tab}
                aria-controls={partId(tab)}
                onClick={() => setActiveTab(tab)}
              >
                {t(tab === DETAIL_TABS.CHAT ? 'dashboard_chip_chat' : 'responses_title_text')}
                {tab === DETAIL_TABS.CHAT && unread > 0 && (
                  <span className="badge rounded-pill text-bg-primary ms-1 response-detail-unread">
                    <span aria-hidden="true">{unread}</span>
                    <span className="visually-hidden">{t('response_detail_unread_messages', { count: unread })}</span>
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {answers}
      {!tabs && (
        <div
          ref={splitterRef}
          className="response-detail-splitter"
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-label={t('response_detail_splitter_label')}
          aria-valuenow={splitter.ratio}
          aria-valuemin={0}
          aria-valuemax={100}
          onKeyDown={splitter.onKeyDown}
          onPointerDown={splitter.onPointerDown}
        >
          <span className="response-detail-splitter-grip" aria-hidden="true" />
        </div>
      )}
      <section className="response-detail-part response-detail-chat" {...partProps(DETAIL_TABS.CHAT)}>
        {!tabs && (
          <h4 className="response-detail-part-title">
            {t('chat_messages_label')}
            <span className="response-detail-part-count">{` (${chat.messages.length})`}</span>
          </h4>
        )}
        {tabs && digest.length > 0 && (
          <p className="response-detail-digest">
            <span className="visually-hidden">{t('response_detail_digest_label')}</span>
            {digest.map((entry) => (
              <span className="badge rounded-pill text-bg-light border response-detail-digest-item" key={entry.number}>
                {`${t('dashboard_item_short', { number: entry.number })} ${entry.text}`}
              </span>
            ))}
          </p>
        )}
        <GroupChat
          messages={chat.messages}
          loading={chat.loading}
          sending={chat.sending}
          error={chatError}
          live={live}
          chatRoomId={chat.chatRoomId}
          onSend={chat.send}
          authorName={authorName}
          isOwnMessage={isTeacherMessage}
        />
      </section>
    </div>
  );
}
