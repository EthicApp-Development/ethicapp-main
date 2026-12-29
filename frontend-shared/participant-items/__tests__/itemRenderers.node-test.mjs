import assert from 'node:assert/strict';
import test from 'node:test';
import { ITEM_RENDERERS, phaseItemViews, resolveItemRenderer } from '../itemRenderers.js';

function item(itemInstanceId, order, overrides = {}) {
  return {
    itemInstanceId,
    itemKey: `key-${itemInstanceId}`,
    itemType: 'semantic-differential',
    definitionSchema: 'semantic-differential/v1',
    definition: { q_text: `Item ${itemInstanceId}`, points: 5 },
    revision: 1,
    order,
    ...overrides
  };
}

test('a semantic differential item of semantic-differential/v1 gets its renderer', () => {
  assert.equal(resolveItemRenderer(item(1, 1)), ITEM_RENDERERS.semanticDifferential);
});

test('an item the app cannot show gets no renderer, so the unavailable-item notice', () => {
  for (const unavailable of [
    item(1, 1, { itemType: 'rankable-list', definitionSchema: 'rankable-list/v1' }),
    item(1, 1, { itemType: 'open-response', definitionSchema: 'open-response/v1' }),
    item(1, 1, { definitionSchema: 'semantic-differential/v2' }),
    item(1, 1, { definitionSchema: undefined }),
    item(1, 1, { itemType: undefined }),
    item(1, 1, { itemType: 'constructor' }),
    null
  ]) {
    assert.equal(resolveItemRenderer(unavailable), null, JSON.stringify(unavailable));
  }
});

test('a phase renders its items in order, mixing types, the first one marked', () => {
  const phase = {
    tasks: [
      item(12, 3),
      item(10, 1),
      item(11, 2, { itemType: 'rankable-list', definitionSchema: 'rankable-list/v1' }),
      // An entry that names no item instance is left out.
      { order: 0, itemType: 'semantic-differential', definitionSchema: 'semantic-differential/v1' }
    ]
  };

  const views = phaseItemViews(phase).map(({ itemInstanceId, renderer, first }) => [itemInstanceId, renderer, first]);
  assert.deepEqual(views, [
    [10, ITEM_RENDERERS.semanticDifferential, true],
    [11, null, false],
    [12, ITEM_RENDERERS.semanticDifferential, false]
  ]);
  assert.equal(phaseItemViews(phase)[0].item.itemKey, 'key-10');
});

test('a phase without items, or without a phase, has no item views', () => {
  assert.deepEqual(phaseItemViews({ tasks: [] }), []);
  assert.deepEqual(phaseItemViews({}), []);
  assert.deepEqual(phaseItemViews(null), []);
});
