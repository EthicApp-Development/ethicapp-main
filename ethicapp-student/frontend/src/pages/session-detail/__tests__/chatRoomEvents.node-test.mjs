import assert from 'node:assert/strict';
import test from 'node:test';
import { withChatRoomRefresh } from '../chatRoomEvents.js';

test('an onChatMessage event refreshes the chat of its room (#1377)', () => {
  const once = withChatRoomRefresh({}, { chatRoomId: 701 });
  assert.deepEqual(once, { 701: 1 });
  assert.deepEqual(withChatRoomRefresh(once, { chatRoomId: '701' }), { 701: 2 });
  assert.deepEqual(withChatRoomRefresh(once, { chatRoomId: 702 }), { 701: 1, 702: 1 });
});

test('an event that names no room changes nothing, whatever question it carries', () => {
  const tokens = { 701: 3 };
  for (const payload of [undefined, null, {}, { chatRoomId: null }, { chatRoomId: 0 }, { questionId: 501 }]) {
    assert.equal(withChatRoomRefresh(tokens, payload), tokens, JSON.stringify(payload));
  }
});
