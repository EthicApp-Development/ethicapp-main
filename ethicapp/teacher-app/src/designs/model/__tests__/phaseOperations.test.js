// @vitest-environment node
// Phase operations of the editor's model (#1552): stable keys, new keys on
// duplicate, previous phases after a move or a delete.
import { describe, expect, it } from 'vitest';
import { isKey } from '@ethicapp/common/item-keys.js';
import { CHANGE_KINDS } from '../changes.js';
import { phaseDeletionImpact } from '../designDocument.js';
import { OPERATION_REFUSALS } from '../operationResults.js';
import { addPhase, deletePhase, duplicatePhase, movePhase } from '../phaseOperations.js';
import { itemKeys, keyRuleErrors, phaseKeys, phaseOf, sampleDesign } from './modelTestSupport.js';

describe('addPhase', () => {
  it('adds an individual phase with no items at the end, keeping every key', () => {
    const { document, keys } = sampleDesign();

    const result = addPhase(document);

    expect(result.ok).toBe(true);
    const added = result.document.phases[3];
    expect(phaseKeys(result.document).slice(0, 3)).toEqual([keys.p1, keys.p2, keys.p3]);
    expect(isKey(added.key)).toBe(true);
    expect(added).toMatchObject({ mode: 'individual', items: [], prevPhasesResponse: [] });
    expect(result.document.phases[0]).toBe(document.phases[0]);
    expect(result.change).toEqual({ kind: CHANGE_KINDS.PHASE_ADDED, phaseKey: added.key, phaseNumber: 4 });
    expect(keyRuleErrors(result.document)).toEqual([]);
  });

  it('refuses what is not a v2 document', () => {
    expect(addPhase({ phases: [] })).toEqual({ ok: false, reason: OPERATION_REFUSALS.NOT_A_DESIGN });
  });
});

describe('duplicatePhase', () => {
  it('copies the phase after it with new keys, its agents receiving the copies', () => {
    const { document, keys } = sampleDesign();

    const result = duplicatePhase(document, keys.p2);

    const copy = result.document.phases[2];
    expect(phaseKeys(result.document)).toEqual([keys.p1, keys.p2, copy.key, keys.p3]);
    expect(copy.key).not.toBe(keys.p2);
    expect(copy.items.map((item) => item.key)).not.toContain(keys.q3);
    expect(copy.items.map((item) => item.definition.q_text))
      .toEqual(['Did your view change?', 'Order the people by responsibility.']);
    expect(copy.prevPhasesResponse).toEqual([keys.p1]);
    expect(copy.externalServices.contextItemKeys).toEqual([copy.items[0].key]);
    expect(itemKeys(result.document, keys.p2)).toEqual([keys.q3, keys.r1]);
    expect(result.change).toEqual({
      kind: CHANGE_KINDS.PHASE_DUPLICATED,
      phaseKey: copy.key,
      phaseNumber: 3,
      sourceKey: keys.p2,
      sourceNumber: 2,
      itemCount: 2
    });
    expect(keyRuleErrors(result.document)).toEqual([]);
  });

  it('refuses an unknown phase', () => {
    const { document } = sampleDesign();

    expect(duplicatePhase(document, 'nope')).toEqual({
      ok: false, reason: OPERATION_REFUSALS.PHASE_NOT_FOUND, phaseKey: 'nope'
    });
  });
});

describe('movePhase', () => {
  it('moves a phase to a position, keys unchanged, and drops previous phases that no longer come before', () => {
    const { document, keys } = sampleDesign();

    const result = movePhase(document, keys.p3, 0);

    expect(phaseKeys(result.document)).toEqual([keys.p3, keys.p1, keys.p2]);
    expect(itemKeys(result.document, keys.p3)).toEqual([keys.q4]);
    expect(phaseOf(result.document, keys.p3).prevPhasesResponse).toEqual([]);
    expect(phaseOf(result.document, keys.p2).prevPhasesResponse).toEqual([keys.p1]);
    expect(phaseOf(result.document, keys.p2)).toBe(document.phases[1]);
    expect(result.change).toEqual({
      kind: CHANGE_KINDS.PHASE_MOVED,
      phaseKey: keys.p3,
      from: { phaseNumber: 3 },
      to: { phaseNumber: 1 },
      previousPhasesDropped: [{ phaseKey: keys.p3, phaseNumber: 1, droppedKeys: [keys.p1, keys.p2] }]
    });
    expect(keyRuleErrors(result.document)).toEqual([]);
  });

  it('moves a phase down and clamps a position past the end', () => {
    const { document, keys } = sampleDesign();

    const result = movePhase(document, keys.p1, 10);

    expect(phaseKeys(result.document)).toEqual([keys.p2, keys.p3, keys.p1]);
    expect(phaseOf(result.document, keys.p2).prevPhasesResponse).toEqual([]);
    expect(phaseOf(result.document, keys.p3).prevPhasesResponse).toEqual([keys.p2]);
    expect(result.change.to).toEqual({ phaseNumber: 3 });
    expect(keyRuleErrors(result.document)).toEqual([]);
  });

  it('changes nothing when the phase stays where it is', () => {
    const { document, keys } = sampleDesign();

    expect(movePhase(document, keys.p2, 1)).toEqual({ ok: true, document, change: null });
  });
});

describe('deletePhase', () => {
  it('deletes the phase and its key from the later phases, keeping every other key', () => {
    const { document, keys } = sampleDesign();

    const result = deletePhase(document, keys.p1);

    expect(phaseKeys(result.document)).toEqual([keys.p2, keys.p3]);
    expect(itemKeys(result.document, keys.p2)).toEqual([keys.q3, keys.r1]);
    expect(phaseOf(result.document, keys.p2).prevPhasesResponse).toEqual([]);
    expect(phaseOf(result.document, keys.p3).prevPhasesResponse).toEqual([keys.p2]);
    expect(result.change).toEqual({
      kind: CHANGE_KINDS.PHASE_DELETED,
      phaseKey: keys.p1,
      phaseNumber: 1,
      itemCount: 2,
      previousPhasesDropped: [
        { phaseKey: keys.p2, phaseNumber: 1, droppedKeys: [keys.p1] },
        { phaseKey: keys.p3, phaseNumber: 2, droppedKeys: [keys.p1] }
      ]
    });
    expect(keyRuleErrors(result.document)).toEqual([]);
  });

  it('can leave a design with no phase', () => {
    const { document, keys } = sampleDesign();

    let current = document;
    for (const key of [keys.p1, keys.p2, keys.p3]) {
      current = deletePhase(current, key).document;
    }

    expect(current.phases).toEqual([]);
  });

  it('lists what deleting a phase takes away', () => {
    const { document, keys } = sampleDesign();

    expect(phaseDeletionImpact(document, keys.p1)).toEqual({
      phaseKey: keys.p1,
      phaseNumber: 1,
      items: [
        { itemKey: keys.q1, itemNumber: 1, itemType: 'semantic-differential', itemLabel: 'Should Ana report her colleague?' },
        { itemKey: keys.q2, itemNumber: 2, itemType: 'semantic-differential', itemLabel: 'How serious is the mistake?' }
      ],
      shownIn: [{ phaseKey: keys.p2, phaseNumber: 2 }, { phaseKey: keys.p3, phaseNumber: 3 }]
    });
    expect(phaseDeletionImpact(document, 'nope')).toBeNull();
  });
});
