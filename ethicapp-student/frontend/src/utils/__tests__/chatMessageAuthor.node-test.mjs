import assert from 'node:assert/strict';
import test from 'node:test';
import { chatMessageAuthorName } from '../chatMessageAuthor.js';

test('an external agent message shows the author_name the room route sends (#1026)', () => {
  assert.equal(chatMessageAuthorName({ author_name: 'agente' }, 'external_service'), 'agente');
  assert.equal(chatMessageAuthorName({ author_name: '  Profe Ana ' }, 'external_service'), 'Profe Ana');
});

test('an external agent message without author_name has no name, so the overlay shows its fallback', () => {
  assert.equal(chatMessageAuthorName({ author_name: '   ' }, 'external_service'), '');
  assert.equal(chatMessageAuthorName({}, 'external_service'), '');
});

test("a participant's or the teacher's message has no name here, whatever the row holds", () => {
  assert.equal(chatMessageAuthorName({ author_name: 'Real Name' }, 'A'), '');
  assert.equal(chatMessageAuthorName({ author_name: 'Teacher Name' }, 'P'), '');
  // Legacy field names are no longer read (#1377).
  assert.equal(chatMessageAuthorName({ display_name: 'Shown' }, 'A'), '');
  assert.equal(chatMessageAuthorName({ username: 'user-1' }, ''), '');
});
