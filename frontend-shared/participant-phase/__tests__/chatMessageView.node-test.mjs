import assert from 'node:assert/strict';
import test from 'node:test';
import {
  messageDepth,
  participantsByUserIdOf,
  resolveDisplayName,
  summarizeMessageForReply
} from '../chatMessageView.js';

const t = (key) => key;

const participants = participantsByUserIdOf([
  { user_id: 4, firstname: 'Ana', lastname: 'Soto', anon_mask: 'Integrante A' },
  { user_id: 5, name: 'Luis Pérez' },
  { user_id: 0, name: 'Nobody' },
  null
]);

test('participantsByUserIdOf keeps the members with a positive user id', () => {
  assert.deepEqual(Object.keys(participants), ['4', '5']);
  assert.deepEqual(participantsByUserIdOf(undefined), {});
});

test('resolveDisplayName names agents, the teacher, masks and members', () => {
  assert.equal(resolveDisplayName({ authorRole: 'external_service', authorName: 'Tutor' }, participants, false, t), 'Tutor');
  assert.equal(resolveDisplayName({ authorRole: 'external_service' }, participants, false, t), 'sessionDetail.chatExternalAgentAuthor');
  assert.equal(resolveDisplayName({ authorRole: 'P', authorId: 4 }, participants, true, t), 'sessionDetail.chatTeacherAuthor');
  assert.equal(resolveDisplayName({ authorId: 4 }, participants, true, t), 'Integrante A');
  assert.equal(resolveDisplayName({ authorId: 5 }, participants, true, t), 'sessionDetail.chatAnonymousAuthor');
  assert.equal(resolveDisplayName({ authorId: 4 }, participants, false, t), 'Ana Soto');
  assert.equal(resolveDisplayName({ authorId: 5 }, participants, false, t), 'Luis Pérez');
  assert.equal(resolveDisplayName({ authorId: 9 }, participants, false, t), 'sessionDetail.chatPeerAuthor');
});

test('summarizeMessageForReply prefers the tutor feedback summary, then its title, then the text', () => {
  assert.equal(summarizeMessageForReply({ atsFeedback: { summary: ' Good ', title: 'T' }, content: 'x' }), 'Good');
  assert.equal(summarizeMessageForReply({ atsFeedback: { title: ' Title ' }, content: 'x' }), 'Title');
  assert.equal(summarizeMessageForReply({ content: 'Hello' }), 'Hello');
  assert.equal(summarizeMessageForReply(null), '');
});

test('messageDepth follows the replies up to three levels and stops at loops', () => {
  const byId = {
    1: { id: 1, parentId: null },
    2: { id: 2, parentId: 1 },
    3: { id: 3, parentId: 2 },
    4: { id: 4, parentId: 3 },
    5: { id: 5, parentId: 4 },
    6: { id: 6, parentId: 7 },
    7: { id: 7, parentId: 6 }
  };
  assert.equal(messageDepth(byId[1], byId), 0);
  assert.equal(messageDepth(byId[3], byId), 2);
  assert.equal(messageDepth(byId[5], byId), 3);
  assert.equal(messageDepth(byId[6], byId), 2);
  assert.equal(messageDepth({ id: 8, parentId: 99 }, byId), 0);
});
