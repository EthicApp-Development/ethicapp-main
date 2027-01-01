import assert from 'node:assert/strict';
import test from 'node:test';
import { chatTranscriptLoadKey, hasChatRoom, visibleChatMessages } from '../chatTranscript.js';

test('a chat has a room only with a positive room id', () => {
  assert.equal(hasChatRoom(42), true);
  assert.equal(hasChatRoom(null), false);
  assert.equal(hasChatRoom(0), false);
  assert.equal(hasChatRoom(-3), false);
  assert.equal(hasChatRoom(Number.NaN), false);
});

test('a closed chat, or one without a room, loads nothing', () => {
  assert.equal(chatTranscriptLoadKey({ isOpen: false, chatRoomId: 42, chatRefreshToken: 3, openCount: 1 }), null);
  assert.equal(chatTranscriptLoadKey({ isOpen: true, chatRoomId: null, chatRefreshToken: 3, openCount: 1 }), null);
});

test('each opening, room change and refresh is another load', () => {
  const key = chatTranscriptLoadKey({ isOpen: true, chatRoomId: 42, chatRefreshToken: 0, openCount: 1 });

  assert.equal(key, chatTranscriptLoadKey({ isOpen: true, chatRoomId: 42, chatRefreshToken: undefined, openCount: 1 }),
    'a room with no refresh yet counts as refresh 0');
  assert.notEqual(chatTranscriptLoadKey({ isOpen: true, chatRoomId: 42, chatRefreshToken: 0, openCount: 2 }), key);
  assert.notEqual(chatTranscriptLoadKey({ isOpen: true, chatRoomId: 43, chatRefreshToken: 0, openCount: 1 }), key);
  assert.notEqual(chatTranscriptLoadKey({ isOpen: true, chatRoomId: 42, chatRefreshToken: 1, openCount: 1 }), key);
});

test('the chat lists only the messages with content', () => {
  const messages = [{ id: 1, content: 'Hola' }, { id: 2, content: '' }, { id: 3, content: 'Chao' }];

  assert.deepEqual(visibleChatMessages(messages).map((message) => message.id), [1, 3]);
});
