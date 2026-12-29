// @vitest-environment node
// Item operations of the editor's model (#1552): stable keys, new keys on
// duplicate, the per-phase limits, context items, and moveItem within and
// across phases.
import { describe, expect, it } from 'vitest';
import { isKey } from '@ethicapp/common/item-keys.js';
import { CHANGE_KINDS } from '../changes.js';
import {
  addItem,
  addItemRefusal,
  deleteItem,
  duplicateItem,
  moveItem,
  moveItemRefusal
} from '../itemOperations.js';
import { ADDABLE_ITEM_TYPES, newItemOfType } from '../itemTemplates.js';
import { OPERATION_REFUSALS } from '../operationResults.js';
import { deepFreeze, itemKeys, keyRuleErrors, phaseOf, sampleDesign, sdItem } from './modelTestSupport.js';

const SD = 'semantic-differential';

function contextKeysOf(document, phaseKey) {
  return phaseOf(document, phaseKey).externalServices?.contextItemKeys;
}

// The sample design with a third semantic differential question in P1, the
// most a phase may hold.
function designWithFullPhase() {
  const { document, keys } = sampleDesign();
  const result = addItem(document, keys.p1, SD);
  return { document: deepFreeze(result.document), keys: { ...keys, q5: result.change.itemKey } };
}

describe('item templates', () => {
  it('builds a new semantic differential question with a new key', () => {
    expect(ADDABLE_ITEM_TYPES).toEqual([SD]);
    const item = newItemOfType(SD);
    expect(isKey(item.key)).toBe(true);
    expect(item).toMatchObject({ type: SD, definitionSchema: 'semantic-differential/v1' });
    expect(newItemOfType('rankable-list')).toBeNull();
  });
});

describe('addItem', () => {
  it('adds a question of the type at the end of the phase, keeping every key', () => {
    const { document, keys } = sampleDesign();

    const result = addItem(document, keys.p3, SD);

    const added = result.change.itemKey;
    expect(itemKeys(result.document, keys.p3)).toEqual([keys.q4, added]);
    expect(isKey(added)).toBe(true);
    expect(result.document.phases[0]).toBe(document.phases[0]);
    expect(result.change).toEqual({
      kind: CHANGE_KINDS.ITEM_ADDED, itemKey: added, itemType: SD, itemNumber: 2, phaseKey: keys.p3, phaseNumber: 3
    });
    expect(contextKeysOf(result.document, keys.p3)).toBeUndefined();
  });

  it('adds at a position, and selects the question for the agents of a phase with an explicit list', () => {
    const { document, keys } = sampleDesign();

    const result = addItem(document, keys.p2, SD, { index: 0 });

    const added = result.change.itemKey;
    expect(itemKeys(result.document, keys.p2)).toEqual([added, keys.q3, keys.r1]);
    expect(contextKeysOf(result.document, keys.p2)).toEqual([keys.q3, added]);
    expect(contextKeysOf(document, keys.p2)).toEqual([keys.q3]);
    expect(result.change.itemNumber).toBe(1);
    expect(keyRuleErrors(result.document)).toEqual([]);
  });

  it('refuses a type past its limit in the phase, with the limit', () => {
    const { document, keys } = designWithFullPhase();

    expect(addItem(document, keys.p1, SD)).toEqual({
      ok: false, reason: OPERATION_REFUSALS.ITEM_LIMIT_REACHED, phaseKey: keys.p1, itemType: SD, limit: 3
    });
    expect(addItemRefusal(document, keys.p2, SD)).toBeNull();
  });

  it('refuses a type the editor cannot add and an unknown phase', () => {
    const { document, keys } = sampleDesign();

    expect(addItem(document, keys.p1, 'rankable-list')).toEqual({
      ok: false, reason: OPERATION_REFUSALS.UNKNOWN_ITEM_TYPE, itemType: 'rankable-list'
    });
    expect(addItem(document, 'nope', SD)).toEqual({
      ok: false, reason: OPERATION_REFUSALS.PHASE_NOT_FOUND, phaseKey: 'nope'
    });
  });
});

describe('duplicateItem', () => {
  it('copies the item after it with a new key, the others keeping theirs', () => {
    const { document, keys } = sampleDesign();

    const result = duplicateItem(document, keys.q3);

    const copy = result.change.itemKey;
    expect(itemKeys(result.document, keys.p2)).toEqual([keys.q3, copy, keys.r1]);
    expect(copy).not.toBe(keys.q3);
    expect(phaseOf(result.document, keys.p2).items[1].definition)
      .toEqual(phaseOf(document, keys.p2).items[0].definition);
    expect(contextKeysOf(result.document, keys.p2)).toEqual([keys.q3, copy]);
    expect(result.change).toEqual({
      kind: CHANGE_KINDS.ITEM_DUPLICATED,
      itemKey: copy,
      itemType: SD,
      itemNumber: 2,
      itemLabel: 'Did your view change?',
      sourceKey: keys.q3,
      phaseKey: keys.p2,
      phaseNumber: 2
    });
    expect(keyRuleErrors(result.document)).toEqual([]);
  });

  it('refuses a copy past the limit of its type', () => {
    const { document, keys } = sampleDesign();

    expect(duplicateItem(document, keys.r1)).toMatchObject({
      ok: false, reason: OPERATION_REFUSALS.ITEM_LIMIT_REACHED, itemType: 'rankable-list', limit: 1
    });
    expect(duplicateItem(document, 'nope')).toEqual({
      ok: false, reason: OPERATION_REFUSALS.ITEM_NOT_FOUND, itemKey: 'nope'
    });
  });
});

describe('deleteItem', () => {
  it('deletes the item and its key from the context items, keeping every other key', () => {
    const { document, keys } = sampleDesign();

    const result = deleteItem(document, keys.r1);

    expect(itemKeys(result.document, keys.p2)).toEqual([keys.q3]);
    expect(contextKeysOf(result.document, keys.p2)).toEqual([keys.q3]);
    expect(result.change).toEqual({
      kind: CHANGE_KINDS.ITEM_DELETED,
      itemKey: keys.r1,
      itemType: 'rankable-list',
      itemNumber: 2,
      itemLabel: 'Order the people by responsibility.',
      phaseKey: keys.p2,
      phaseNumber: 2
    });
  });

  it('removes a context list left empty, so the agents receive every item left', () => {
    const { document, keys } = sampleDesign();

    const result = deleteItem(document, keys.q3);

    expect(itemKeys(result.document, keys.p2)).toEqual([keys.r1]);
    expect(contextKeysOf(result.document, keys.p2)).toBeUndefined();
    expect(phaseOf(result.document, keys.p2).externalServices.enabledServiceIds).toEqual(['polyadic']);
    expect(keyRuleErrors(result.document)).toEqual([]);
  });
});

describe('moveItem', () => {
  it('moves an item within its phase, every key and the context items unchanged', () => {
    const { document, keys } = sampleDesign();

    const result = moveItem(document, keys.r1, keys.p2, 0);

    expect(itemKeys(result.document, keys.p2)).toEqual([keys.r1, keys.q3]);
    expect(contextKeysOf(result.document, keys.p2)).toEqual([keys.q3]);
    expect(result.document.phases[0]).toBe(document.phases[0]);
    expect(result.change).toEqual({
      kind: CHANGE_KINDS.ITEM_MOVED,
      itemKey: keys.r1,
      itemType: 'rankable-list',
      itemLabel: 'Order the people by responsibility.',
      from: { phaseKey: keys.p2, phaseNumber: 2, itemNumber: 2 },
      to: { phaseKey: keys.p2, phaseNumber: 2, itemNumber: 1 }
    });
  });

  it('changes nothing when the item stays where it is, and clamps a position past the end', () => {
    const { document, keys } = sampleDesign();

    expect(moveItem(document, keys.q2, keys.p1, 1)).toEqual({ ok: true, document, change: null });
    expect(moveItem(document, keys.q2, keys.p1, 9)).toEqual({ ok: true, document, change: null });
    expect(itemKeys(moveItem(document, keys.q1, keys.p1, 9).document, keys.p1)).toEqual([keys.q2, keys.q1]);
  });

  it('moves an item to another phase as one operation, with the same key and content', () => {
    const { document, keys } = sampleDesign();

    const result = moveItem(document, keys.q1, keys.p2, 1);

    expect(itemKeys(result.document, keys.p1)).toEqual([keys.q2]);
    expect(itemKeys(result.document, keys.p2)).toEqual([keys.q3, keys.q1, keys.r1]);
    expect(phaseOf(result.document, keys.p2).items[1]).toBe(document.phases[0].items[0]);
    expect(contextKeysOf(result.document, keys.p2)).toEqual([keys.q3, keys.q1]);
    expect(result.change).toMatchObject({
      kind: CHANGE_KINDS.ITEM_MOVED,
      itemKey: keys.q1,
      from: { phaseKey: keys.p1, phaseNumber: 1, itemNumber: 1 },
      to: { phaseKey: keys.p2, phaseNumber: 2, itemNumber: 2 }
    });
    expect(keyRuleErrors(result.document)).toEqual([]);
  });

  it('takes a departing item out of its phase\'s context items', () => {
    const { document, keys } = sampleDesign();

    const result = moveItem(document, keys.q3, keys.p3, 0);

    expect(itemKeys(result.document, keys.p2)).toEqual([keys.r1]);
    expect(contextKeysOf(result.document, keys.p2)).toBeUndefined();
    expect(itemKeys(result.document, keys.p3)).toEqual([keys.q3, keys.q4]);
    expect(contextKeysOf(result.document, keys.p3)).toBeUndefined();
    expect(keyRuleErrors(result.document)).toEqual([]);
  });

  it('refuses a move into a phase that holds the limit of the type, but not out of it', () => {
    const { document, keys } = designWithFullPhase();
    const fourth = sdItem('A fourth question');
    const overLimit = deepFreeze({
      ...document,
      phases: document.phases.map((phase, index) => (
        index === 0 ? { ...phase, items: [...phase.items, fourth] } : phase
      ))
    });

    expect(moveItem(document, keys.q3, keys.p1, 0)).toEqual({
      ok: false, reason: OPERATION_REFUSALS.ITEM_LIMIT_REACHED, phaseKey: keys.p1, itemType: SD, limit: 3
    });
    expect(moveItemRefusal(document, keys.q1, keys.p1)).toBeNull();
    expect(moveItem(overLimit, fourth.key, keys.p3, 1).ok).toBe(true);
  });

  it('refuses an unknown item or phase', () => {
    const { document, keys } = sampleDesign();

    expect(moveItem(document, 'nope', keys.p1, 0)).toMatchObject({ reason: OPERATION_REFUSALS.ITEM_NOT_FOUND });
    expect(moveItem(document, keys.q1, 'nope', 0)).toMatchObject({ reason: OPERATION_REFUSALS.PHASE_NOT_FOUND });
  });
});
