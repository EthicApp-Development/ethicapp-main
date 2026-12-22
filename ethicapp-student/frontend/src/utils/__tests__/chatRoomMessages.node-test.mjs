import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MARKDOWN,
  PLAIN_TEXT,
  chatMessageRequest,
  chatRoomMessages,
  chatSendErrorMessage,
  normalizeChatMessage,
  renderedContentType
} from '../chatRoomMessages.js';

// A row of GET /chat_rooms/:id/messages.
function row(overrides = {}) {
  return {
    id: 41,
    uid: 9,
    author_role: 'A',
    author_name: 'Ana Pérez',
    external_service_id: null,
    content: '  Hola  ',
    content_type: 'text/plain',
    stime: '2026-12-22T10:00:00.000Z',
    parent_id: null,
    item_instance_id: null,
    ...overrides
  };
}

test('reads a room route row with its own field names', () => {
  assert.deepEqual(normalizeChatMessage(row({ parent_id: 40 })), {
    id: 41,
    authorId: 9,
    authorName: '',
    authorRole: 'A',
    externalServiceId: '',
    content: 'Hola',
    contentType: PLAIN_TEXT,
    atsFeedback: null,
    createdAt: '2026-12-22T10:00:00.000Z',
    parentId: 40
  });
});

test('drops rows without an id, and reads no legacy field names (#1377)', () => {
  assert.equal(normalizeChatMessage(row({ id: null, msgid: 41 })), null);
  const legacy = normalizeChatMessage(row({ uid: null, user_id: 9, stime: undefined, date: 'x', parent_id: undefined, parentId: 40 }));
  assert.equal(legacy.authorId, null);
  assert.equal(legacy.createdAt, '');
  assert.equal(legacy.parentId, null);
  assert.deepEqual(chatRoomMessages({ chat_messages: [row(), row({ id: 0 })] }).map(({ id }) => id), [41]);
  assert.deepEqual(chatRoomMessages({ chat_transcript: [row()] }), []);
});

test('renders a person\'s message as plain text, whatever its row says (decision I)', () => {
  assert.equal(normalizeChatMessage(row({ content_type: 'text/markdown' })).contentType, PLAIN_TEXT);
  assert.equal(normalizeChatMessage(row({ author_role: 'P', content_type: 'text/markdown' })).contentType, PLAIN_TEXT);
  assert.equal(renderedContentType({ authorRole: 'A', contentType: MARKDOWN }), PLAIN_TEXT);
});

test('renders an external agent\'s Markdown as Markdown, and its plain text as plain text', () => {
  const agent = normalizeChatMessage(row({ uid: null, author_role: 'external_service', author_name: 'agente', content_type: 'text/markdown', content: '**Idea**' }));
  assert.equal(agent.contentType, MARKDOWN);
  assert.equal(agent.authorName, 'agente');
  assert.equal(normalizeChatMessage(row({ author_role: 'external_service' })).contentType, PLAIN_TEXT);
});

test('reads the tutor\'s structured feedback', () => {
  const message = normalizeChatMessage(row({ author_role: 'external_service', content: 'ATS_FEEDBACK_V1: {"summary":"Bien"}' }));
  assert.deepEqual(message.atsFeedback, { summary: 'Bien' });
  assert.equal(normalizeChatMessage(row({ author_role: 'external_service', content: 'ATS_FEEDBACK_V1: {no' })).atsFeedback, null);
});

test('never reads the tutor\'s feedback prefix in a person\'s message', () => {
  const content = 'ATS_FEEDBACK_V1: {"summary":"Bien"}';
  for (const authorRole of ['A', 'P', '']) {
    const message = normalizeChatMessage(row({ author_role: authorRole, content }));
    assert.equal(message.atsFeedback, null, authorRole);
    assert.equal(message.content, content);
  }
});

test('posts plain text with the reply\'s parent, if any', () => {
  assert.deepEqual(chatMessageRequest('  Hola grupo ', 40), { content: 'Hola grupo', content_type: 'text/plain', parent_id: 40 });
  assert.deepEqual(chatMessageRequest('Hola', null), { content: 'Hola', content_type: 'text/plain', parent_id: null });
  assert.deepEqual(chatMessageRequest('Hola', 1.5), { content: 'Hola', content_type: 'text/plain', parent_id: null });
});

test('shows the server\'s own message for UNSUPPORTED_CONTENT_TYPE, the app\'s otherwise', () => {
  const t = (key) => key;
  const refused = { response: { status: 400, data: { code: 'UNSUPPORTED_CONTENT_TYPE', error: 'Los mensajes deben ser texto plano.' } } };
  assert.equal(chatSendErrorMessage(refused, t), 'Los mensajes deben ser texto plano.');
  assert.equal(chatSendErrorMessage({ response: { status: 403, data: { error: 'Access denied' } } }, t), 'sessionDetail.chatSendError');
  assert.equal(chatSendErrorMessage({ response: { data: { code: 'UNSUPPORTED_CONTENT_TYPE', error: ' ' } } }, t), 'sessionDetail.chatSendError');
  assert.equal(chatSendErrorMessage(new Error('Network Error'), t), 'sessionDetail.chatSendError');
});
