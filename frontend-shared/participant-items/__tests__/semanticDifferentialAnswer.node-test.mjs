import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ANSWER_PROBLEMS,
  answerProblem,
  countWords,
  effectiveAnswer,
  isEmptyAnswer,
  minimumJustificationWords,
  normalizeAnswer,
  responseBody,
  sameAnswer,
  savedAnswer,
  scalePoints
} from '../semanticDifferentialAnswer.js';

// A `semantic-differential/v1` definition, as an item instance carries it.
function definition(overrides = {}) {
  return {
    q_text: 'Rate the decision',
    l_pole: 'Wrong',
    r_pole: 'Right',
    points: 5,
    just_required: true,
    justification_minimum_length_required: true,
    min_just_length: 3,
    ...overrides
  };
}

test('counts words as the server does', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('   '), 0);
  assert.equal(countWords(' una  respuesta\ncon   saltos '), 4);
  assert.equal(countWords(null), 0);
});

test('reads the scale from the definition\'s points', () => {
  assert.equal(scalePoints(definition({ points: 7 })), 7);
  assert.equal(scalePoints(definition({ points: 0 })), 0);
  assert.equal(scalePoints({}), 0);
});

test('applies the minimum word count only with its flag, as the server', () => {
  assert.equal(minimumJustificationWords(definition()), 3);
  assert.equal(minimumJustificationWords(definition({ justification_minimum_length_required: false })), null);
  assert.equal(minimumJustificationWords(definition({ min_just_length: 0 })), null);
  // Legacy names of the v1 state are no longer read (#1377).
  assert.equal(minimumJustificationWords({ minWordCount: 5, min_just_length: 5 }), null);
});

test('reads a stored response from its body', () => {
  assert.deepEqual(savedAnswer({ itemInstanceId: 3, body: { value: 2, justification: 'Porque sí' } }),
    { value: 2, justification: 'Porque sí' });
  assert.deepEqual(savedAnswer({ itemInstanceId: 3, body: { value: 4 } }), { value: 4, justification: '' });
  assert.equal(savedAnswer(undefined), null);
  // The v1 names next to the body are not read.
  assert.deepEqual(savedAnswer({ selection: 2, justification: 'Legacy', sel: 1, comment: 'x' }),
    { value: null, justification: '' });
});

test('fills what the draft did not change from the stored answer', () => {
  const saved = { value: 4, justification: 'Antes' };
  assert.deepEqual(effectiveAnswer({ justification: 'Ahora' }, saved), { value: 4, justification: 'Ahora' });
  assert.deepEqual(effectiveAnswer({ value: 2 }, saved), { value: 2, justification: 'Antes' });
  assert.deepEqual(effectiveAnswer(undefined, null), { value: null, justification: '' });
});

test('compares answers trimmed, as stored', () => {
  assert.equal(sameAnswer({ value: 3, justification: ' Hola ' }, { value: 3, justification: 'Hola' }), true);
  assert.equal(sameAnswer({ value: 3, justification: '' }, { value: 3, justification: null }), true);
  assert.equal(sameAnswer({ value: 3 }, { value: 2 }), false);
  assert.deepEqual(normalizeAnswer({ value: '3', justification: '  x ' }), { value: null, justification: 'x' });
  assert.equal(isEmptyAnswer({ justification: '   ' }), true);
  assert.equal(isEmptyAnswer({ value: 1 }), false);
});

test('builds the response body the registry validates: an integer value, a justification or none, never null', () => {
  assert.deepEqual(responseBody({ value: 3, justification: '  uno dos tres ' }), { value: 3, justification: 'uno dos tres' });
  assert.deepEqual(responseBody({ value: 3, justification: '   ' }), { value: 3 });
  assert.deepEqual(responseBody({ value: 3 }), { value: 3 });
  assert.deepEqual(responseBody({ value: 3, justification: null }), { value: 3 });
  assert.ok(!Object.hasOwn(responseBody({ value: 3, justification: '' }), 'justification'));
});

test('finds what the server would refuse', () => {
  const required = definition();

  assert.equal(answerProblem(required, { value: null, justification: 'uno dos tres' }), ANSWER_PROBLEMS.MISSING_VALUE);
  assert.equal(answerProblem(required, { value: 6, justification: 'uno dos tres' }), ANSWER_PROBLEMS.MISSING_VALUE);
  assert.equal(answerProblem(required, { value: 0, justification: 'uno dos tres' }), ANSWER_PROBLEMS.MISSING_VALUE);
  assert.equal(answerProblem(required, { value: 2, justification: '   ' }), ANSWER_PROBLEMS.MISSING_JUSTIFICATION);
  assert.equal(answerProblem(required, { value: 2, justification: 'uno dos' }), ANSWER_PROBLEMS.JUSTIFICATION_TOO_SHORT);
  assert.equal(answerProblem(required, { value: 2, justification: ' uno dos tres ' }), null);
});

test('applies the minimum to an optional justification only when there is one, and only with its flag', () => {
  const optional = definition({ points: 7, just_required: false });

  assert.equal(answerProblem(optional, { value: 7, justification: '' }), null);
  assert.equal(answerProblem(optional, { value: 7, justification: 'corta' }), ANSWER_PROBLEMS.JUSTIFICATION_TOO_SHORT);
  assert.equal(
    answerProblem({ ...optional, justification_minimum_length_required: false }, { value: 7, justification: 'corta' }),
    null
  );
});
