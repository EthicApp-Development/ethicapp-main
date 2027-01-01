import { useCallback, useEffect, useState } from 'react';
import { legacyUserApi } from '../../../api/studentApi.js';
import { chatRoomMessages } from '../../../utils/chatRoomMessages.js';
import { chatTranscriptLoadKey, hasChatRoom, visibleChatMessages } from '../chatTranscript.js';

async function readTranscript(chatRoomId) {
  const { data } = await legacyUserApi.get(`/chat_rooms/${chatRoomId}/messages`);
  return chatRoomMessages(data);
}

/**
 * The transcript of the group's chat room in a phase (#1373, #1377): loaded
 * on each opening of the chat, on a change of room and on each refresh the
 * room's socket events ask for (chatTranscript.js), and by `reload()` after
 * the student sends a message. An answer that arrives after the chat closed
 * or moved on to another load is dropped.
 *
 * Each load is timed with the composing notices' `transcriptRequested()` and
 * reported with `transcriptLoaded()`, so that a writer's message removes
 * their notice (useComposingNotices).
 *
 * @param {object} options
 * @param {boolean} options.isOpen
 * @param {number|null} options.chatRoomId
 * @param {number} [options.chatRefreshToken]
 * @param {() => number} options.transcriptRequested
 * @param {(messages: Array<object>, load: object) => void} options.transcriptLoaded
 * @param {Function} options.t
 * @returns {{ messages: Array<object>, loading: boolean, errorMessage: string,
 *     showError: (message: string) => void, reload: () => Promise<void> }}
 *     `showError` shows another failure, such as a message not sent, until the
 *     next load that succeeds.
 */
export function useChatTranscript({ isOpen, chatRoomId, chatRefreshToken, transcriptRequested, transcriptLoaded, t }) {
  const [messages, setMessages] = useState([]);
  const [errorMessage, setErrorMessage] = useState('');
  const [loadedKey, setLoadedKey] = useState(null);
  const [reloading, setReloading] = useState(false);

  // Each opening of the chat loads it again, and shows "loading" meanwhile.
  // Counted while rendering, as the chat opens.
  const open = Boolean(isOpen);
  const [openCount, setOpenCount] = useState(0);
  const [wasOpen, setWasOpen] = useState(false);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setOpenCount((count) => count + 1);
    }
  }

  const loadKey = chatTranscriptLoadKey({ isOpen: open, chatRoomId, chatRefreshToken, openCount });

  const applyTranscript = useCallback((loadedMessages, requestedAt) => {
    setMessages(visibleChatMessages(loadedMessages));
    transcriptLoaded(loadedMessages, { chatRoomId, requestedAt });
    setErrorMessage('');
  }, [chatRoomId, transcriptLoaded]);

  useEffect(() => {
    if (loadKey === null) {
      return undefined;
    }

    let active = true;
    const requestedAt = transcriptRequested();

    readTranscript(chatRoomId)
      .then((loadedMessages) => {
        if (active) {
          applyTranscript(loadedMessages, requestedAt);
        }
      }, () => {
        if (active) {
          setErrorMessage(t('sessionDetail.chatLoadError'));
        }
      })
      .finally(() => {
        if (active) {
          setLoadedKey(loadKey);
        }
      });

    return () => {
      active = false;
    };
  }, [applyTranscript, chatRoomId, loadKey, t, transcriptRequested]);

  const reload = useCallback(async () => {
    if (!hasChatRoom(chatRoomId)) {
      return;
    }

    setReloading(true);
    const requestedAt = transcriptRequested();

    try {
      applyTranscript(await readTranscript(chatRoomId), requestedAt);
    } catch {
      setErrorMessage(t('sessionDetail.chatLoadError'));
    } finally {
      setReloading(false);
    }
  }, [applyTranscript, chatRoomId, t, transcriptRequested]);

  const loading = reloading || (loadKey !== null && loadedKey !== loadKey);

  return { messages, loading, errorMessage, showError: setErrorMessage, reload };
}
