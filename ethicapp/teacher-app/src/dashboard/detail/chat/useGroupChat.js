// A group's chat in a phase for the response detail panel (#1531, epic
// #1502), the work the AngularJS group-response-detail did for
// teacher-group-chat: it finds the group's chat room, reads its transcript,
// follows its new messages while the teacher can write, and sends the
// teacher's messages.
import { useCallback, useEffect, useRef, useState } from 'react';
import { normalizeChatMessage } from '@ethicapp/teacher-helpers/group-chat-messages.js';
import { mergeChatMessages } from '@ethicapp/teacher-helpers/response-detail.js';
import {
  useTeacherRoom,
  useTeacherSocketEvent,
  useTeacherSocketReconnect
} from '../../../realtime/hooks.js';
import { TEACHER_ROOMS, TEACHER_SOCKET_EVENTS } from '../../../realtime/teacherSocketEvents.js';

const EMPTY_CHAT = Object.freeze({ roomId: null, messages: [], loaded: false, loadFailed: false });

/**
 * @param {{
 *   api: ReturnType<import('../groupChatApi.js').createGroupChatApi>,
 *   groupId: number,
 *   phaseId: number,
 *   descriptorRoomId: number|null,
 *   live: boolean,
 *   enabled?: boolean
 * }} options
 *     - `descriptorRoomId`: the group's room as the descriptor lists it; when
 *       it lists none, the room the server names (GET
 *       /groups/:group_id/responses), which finds a room opened after the
 *       descriptor was read;
 *     - `live`: whether the teacher can write (canUseLiveGroupChat). Only
 *       then are the room's new messages followed, on the socket room
 *       `teacher-group-<groupId>`, as in the AngularJS dashboard;
 *     - `enabled`: false for a phase without chat, which reads nothing.
 * @returns {{
 *   chatRoomId: number|null,
 *   messages: Array<object>,
 *   loading: boolean,
 *   loaded: boolean,
 *   loadFailed: boolean,
 *   sending: boolean,
 *   sendFailed: boolean,
 *   send: (content: string, parentId?: number|null) => Promise<boolean>
 * }} `send` resolves to whether the message was sent.
 */
export function useGroupChat({ api, groupId, phaseId, descriptorRoomId, live, enabled = true }) {
  const [serverRoomId, setServerRoomId] = useState(null);
  const chatRoomId = enabled ? descriptorRoomId ?? serverRoomId : null;
  const [chat, setChat] = useState(EMPTY_CHAT);
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const transcriptRequest = useRef(0);

  // A room the descriptor does not list yet.
  useEffect(() => {
    if (!enabled || descriptorRoomId || !groupId || !phaseId) {
      return undefined;
    }
    let active = true;
    api.chatRoomId(groupId, phaseId)
      .then((roomId) => {
        if (active) {
          setServerRoomId(roomId);
        }
      })
      .catch((error) => console.error('[GroupChat] Cannot read the group\'s chat room.', error));
    return () => {
      active = false;
    };
  }, [api, enabled, descriptorRoomId, groupId, phaseId]);

  // Reads the transcript; what arrived live while it loaded is kept.
  const readTranscript = useCallback(() => {
    if (!chatRoomId) {
      return;
    }
    const request = ++transcriptRequest.current;
    api.messages(chatRoomId)
      .then((messages) => {
        if (request !== transcriptRequest.current) {
          return;
        }
        setChat((current) => ({
          roomId: chatRoomId,
          messages: mergeChatMessages(messages, current.roomId === chatRoomId ? current.messages : []),
          loaded: true,
          loadFailed: false
        }));
      })
      .catch((error) => {
        console.error('[GroupChat] Cannot read the chat messages.', error);
        if (request !== transcriptRequest.current) {
          return;
        }
        setChat((current) => ({
          ...(current.roomId === chatRoomId ? current : EMPTY_CHAT),
          roomId: chatRoomId,
          loadFailed: true
        }));
      });
  }, [api, chatRoomId]);

  // A transcript of another room is never shown: the chat keeps the room
  // it belongs to.
  useEffect(() => {
    readTranscript();
  }, [readTranscript]);

  // Messages missed while the socket was away.
  useTeacherSocketReconnect(readTranscript);

  const following = live && chatRoomId !== null;
  useTeacherRoom(TEACHER_ROOMS.GROUP_CHAT, following ? groupId : null);
  useTeacherSocketEvent(following ? TEACHER_SOCKET_EVENTS.GROUP_CHAT_MESSAGE : null, (payload) => {
    const message = normalizeChatMessage(payload);
    if (message.chatRoomId !== chatRoomId || message.content === '') {
      return;
    }
    setChat((current) => (current.roomId === chatRoomId
      ? { ...current, messages: mergeChatMessages(current.messages, [message]) }
      : { ...EMPTY_CHAT, roomId: chatRoomId, messages: [message] }));
  });

  const send = useCallback(async (content, parentId = null) => {
    const text = typeof content === 'string' ? content.trim() : '';
    if (!text || !live || sending || !chatRoomId) {
      return false;
    }
    setSending(true);
    setSendFailed(false);
    try {
      const sent = await api.send({ chatRoomId, content: text, parentId });
      if (sent?.content) {
        setChat((current) => (current.roomId === chatRoomId
          ? { ...current, messages: mergeChatMessages(current.messages, [sent]) }
          : { ...EMPTY_CHAT, roomId: chatRoomId, messages: [sent] }));
      }
      return true;
    } catch (error) {
      console.error('[GroupChat] Cannot send the teacher\'s message.', error);
      setSendFailed(true);
      return false;
    } finally {
      setSending(false);
    }
  }, [api, chatRoomId, live, sending]);

  const current = chat.roomId === chatRoomId ? chat : EMPTY_CHAT;
  return {
    chatRoomId,
    messages: current.messages,
    loading: chatRoomId !== null && !current.loaded && !current.loadFailed,
    loaded: current.loaded,
    loadFailed: current.loadFailed,
    sending,
    sendFailed,
    send
  };
}
