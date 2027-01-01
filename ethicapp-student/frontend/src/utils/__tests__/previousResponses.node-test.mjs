import assert from 'node:assert/strict';
import test from 'node:test';
import {
  previousPhaseNumbersOf,
  previousResponsesRequestKey,
  previousResponsesView
} from '../previousResponses.js';

test('the earlier phases named by the design, once each and in order', () => {
  assert.deepEqual(previousPhaseNumbersOf({ features: { previousResponses: [3, '1', 3, 0, -2, 'x', 2.5, 2] } }), [1, 2, 3]);
  assert.deepEqual(previousPhaseNumbersOf({ features: {} }), []);
  assert.deepEqual(previousPhaseNumbersOf(null), []);
});

test('a phase asks for previous responses only with earlier phases, a phase and a participant', () => {
  assert.equal(previousResponsesRequestKey({ phaseId: 12, userId: 7, phaseNumbersKey: '1,2' }), '12:7:1,2:0');
  assert.equal(previousResponsesRequestKey({ phaseId: '12', userId: '7', phaseNumbersKey: '1', contentRevision: 2 }), '12:7:1:2');
  assert.equal(previousResponsesRequestKey({ phaseId: 12, userId: 7, phaseNumbersKey: '' }), null);
  assert.equal(previousResponsesRequestKey({ phaseId: Number.NaN, userId: 7, phaseNumbersKey: '1' }), null);
  assert.equal(previousResponsesRequestKey({ phaseId: 12, userId: 0, phaseNumbersKey: '1' }), null);
});

test('a correction, another phase or another participant is another request', () => {
  const base = { phaseId: 12, userId: 7, phaseNumbersKey: '1', contentRevision: 0 };
  const key = previousResponsesRequestKey(base);

  assert.notEqual(previousResponsesRequestKey({ ...base, contentRevision: 1 }), key);
  assert.notEqual(previousResponsesRequestKey({ ...base, phaseId: 13 }), key);
  assert.notEqual(previousResponsesRequestKey({ ...base, userId: 8 }), key);
  assert.notEqual(previousResponsesRequestKey({ ...base, phaseNumbersKey: '1,2' }), key);
});

test('the phase shows nothing without a request, loading until its answer, then the answer', () => {
  assert.deepEqual(previousResponsesView({ key: '12:7:1:0', failed: false, data: { phases: [] } }, null), {
    loading: false,
    failed: false,
    data: null
  });
  assert.deepEqual(previousResponsesView(null, '12:7:1:0'), { loading: true, failed: false, data: null });

  const data = { phases: [{ phaseNumber: 1 }] };
  assert.deepEqual(previousResponsesView({ key: '12:7:1:0', failed: false, data }, '12:7:1:0'), {
    loading: false,
    failed: false,
    data
  });
  assert.deepEqual(previousResponsesView({ key: '12:7:1:0', failed: false, data }, '12:7:1:1'), {
    loading: true,
    failed: false,
    data: null
  }, 'an answer to an older request shows as loading');
  assert.deepEqual(previousResponsesView({ key: '12:7:1:0', failed: true, data: null }, '12:7:1:0'), {
    loading: false,
    failed: true,
    data: null
  });
});
