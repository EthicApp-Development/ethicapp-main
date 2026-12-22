import assert from 'node:assert/strict';
import test from 'node:test';
import { responseRequest } from '../responseRequest.js';

test('sends the item instance, the body and the phase, nothing else (#1377)', () => {
  assert.deepEqual(
    responseRequest({ phaseId: 31, itemInstanceId: 311, body: { value: 3, justification: 'Porque sí' }, value: 3, questionId: 311 }),
    { itemInstanceId: 311, body: { value: 3, justification: 'Porque sí' }, phaseId: 31 }
  );
  assert.deepEqual(responseRequest({ itemInstanceId: '311', body: { value: 3 } }), { itemInstanceId: 311, body: { value: 3 } });
});

test('refuses a request without an item instance or a body, such as the v1 body', () => {
  assert.equal(responseRequest({ phaseId: 31, questionId: 311, value: 3, justification: 'x' }), null);
  assert.equal(responseRequest({ itemInstanceId: 0, body: { value: 3 } }), null);
  assert.equal(responseRequest({ itemInstanceId: 311, body: null }), null);
  assert.equal(responseRequest({ itemInstanceId: 311, body: [3] }), null);
  assert.equal(responseRequest(null), null);
});
