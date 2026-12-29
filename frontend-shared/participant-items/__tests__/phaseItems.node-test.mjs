import assert from 'node:assert/strict';
import test from 'node:test';
import {
  itemInstanceIdOf,
  phaseItems,
  previousPhasesForItem,
  savedResponsesByItemInstanceId
} from '../phaseItems.js';

test('reads the item instance id of a task or a response, and nothing else', () => {
  assert.equal(itemInstanceIdOf({ itemInstanceId: 7 }), 7);
  assert.equal(itemInstanceIdOf({ itemInstanceId: '7' }), 7);
  // Legacy names of the v1 state are not read (#1377).
  assert.equal(itemInstanceIdOf({ id: 7, taskId: 7, questionId: 7 }), null);
  assert.equal(itemInstanceIdOf({ itemInstanceId: 0 }), null);
});

test('orders a phase\'s items by order, then by id', () => {
  const items = phaseItems({
    tasks: [
      { itemInstanceId: 5, order: 2 },
      { itemInstanceId: 4, order: 2 },
      { itemInstanceId: 9, order: 1 },
      { id: 3, order: 0 }
    ]
  });
  assert.deepEqual(items.map(({ itemInstanceId }) => itemInstanceId), [9, 4, 5]);
});

test('maps the stored responses by item instance id', () => {
  const saved = savedResponsesByItemInstanceId({
    responses: [
      { itemInstanceId: 3, iteration: 2, body: { value: 2 } },
      { taskId: 4, selection: 1 },
      { itemInstanceId: 'x', body: { value: 1 } }
    ]
  });
  assert.deepEqual(Object.keys(saved), ['3']);
  assert.deepEqual(saved[3].body, { value: 2 });
  assert.deepEqual(savedResponsesByItemInstanceId(null), {});
});

test('finds the earlier phases\' item in the same place, of the same type', () => {
  const previousResponses = {
    phases: [
      {
        phaseNumber: 1,
        tasks: [
          { taskId: 101, itemInstanceId: 101, itemType: 'semantic-differential', order: 1, responses: [] },
          { taskId: 102, itemInstanceId: 102, itemType: 'semantic-differential', order: 2, responses: [] }
        ]
      },
      { phaseNumber: 2, tasks: [{ itemInstanceId: 201, itemType: 'rankable-list', order: 2, responses: [] }] },
      { phaseNumber: 3, tasks: [] }
    ]
  };

  const phases = previousPhasesForItem(previousResponses, { itemType: 'semantic-differential', order: 2 });
  assert.deepEqual(phases.map(({ phaseNumber, task }) => [phaseNumber, task.itemInstanceId]), [[1, 102]]);
  assert.deepEqual(previousPhasesForItem(null, { itemType: 'semantic-differential', order: 1 }), []);
});
