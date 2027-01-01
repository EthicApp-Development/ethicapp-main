import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeDisclosure,
  disclosureKeyAction,
  handleDisclosureKeyDown,
  toggleDisclosure
} from '../student-result/disclosure.js';

test('toggleDisclosure opens and closes one disclosure, leaving the others', () => {
  const none = new Set();
  const one = toggleDisclosure(none, 'section-0-criterion-1');
  assert.deepEqual([...one], ['section-0-criterion-1']);
  assert.deepEqual([...none], [], 'the previous set is not changed');

  const two = toggleDisclosure(one, 'overview');
  assert.deepEqual([...two].sort(), ['overview', 'section-0-criterion-1']);
  assert.deepEqual([...toggleDisclosure(two, 'section-0-criterion-1')], ['overview']);
});

test('closeDisclosure closes an open disclosure and keeps the set otherwise', () => {
  const open = new Set(['overview', 'section-0-criterion-0']);
  assert.deepEqual([...closeDisclosure(open, 'overview')], ['section-0-criterion-0']);
  assert.equal(closeDisclosure(open, 'section-1-criterion-0'), open);
});

test('Escape closes an open disclosure; other keys do nothing', () => {
  assert.equal(disclosureKeyAction('Escape', true), 'close');
  assert.equal(disclosureKeyAction('Esc', true), 'close');
  assert.equal(disclosureKeyAction('Escape', false), null);
  assert.equal(disclosureKeyAction('Enter', true), null);
  assert.equal(disclosureKeyAction(' ', false), null);
  assert.equal(disclosureKeyAction('Tab', true), null);
});

function keyEvent(key) {
  const calls = [];
  return {
    key,
    calls,
    preventDefault: () => calls.push('preventDefault'),
    stopPropagation: () => calls.push('stopPropagation')
  };
}

test('handleDisclosureKeyDown closes an open disclosure on Escape and stops the key there', () => {
  let closed = 0;
  const escape = keyEvent('Escape');
  handleDisclosureKeyDown(escape, true, () => { closed += 1; });
  assert.equal(closed, 1);
  assert.deepEqual(escape.calls, ['preventDefault', 'stopPropagation']);

  const onClosed = keyEvent('Escape');
  handleDisclosureKeyDown(onClosed, false, () => { closed += 1; });
  const enter = keyEvent('Enter');
  handleDisclosureKeyDown(enter, true, () => { closed += 1; });
  assert.equal(closed, 1, 'a closed disclosure and other keys call nothing');
  assert.deepEqual(onClosed.calls, []);
  assert.deepEqual(enter.calls, []);
});
