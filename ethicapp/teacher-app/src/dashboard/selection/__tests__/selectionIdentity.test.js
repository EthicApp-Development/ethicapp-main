import { describe, expect, it } from 'vitest';
import { distributionMark, groupMark } from '../../itemViews/semanticDifferential/marks.js';
import { normalizeIdentity, resolveSelection, sameIdentity } from '../selectionIdentity.js';

const t = (key, params) => (key === 'dashboard_item_short' ? `I${params.number}` : { group_label: 'Grupo' }[key] ?? key);

// A semantic differential of 3 points in a team phase: Ana (1) and Beto (2)
// in group 7, Carla (3) alone in group 9, who has not answered.
const STATISTICS = Object.freeze({
  distribution: [
    { value: 1, count: 0, participantIds: [] },
    { value: 2, count: 2, participantIds: [1, 2] },
    { value: 3, count: 0, participantIds: [] }
  ],
  groups: [
    {
      groupId: 7,
      groupNumber: 1,
      participantIds: [1, 2],
      values: [{ participantId: 1, value: 2 }, { participantId: 2, value: 2 }]
    },
    { groupId: 9, groupNumber: 2, participantIds: [3], values: [] }
  ]
});
const DEFINITION = Object.freeze({ number: 1, itemKey: 'k80', itemInstanceId: 80 });

function results(statistics = STATISTICS, definition = DEFINITION) {
  return [{
    item: definition,
    statistics,
    entry: { panel: { views: [{ key: 'distribution', mark: distributionMark }, { key: 'groups', mark: groupMark }, { key: 'answers' }] } }
  }];
}

const identity = (viewKey, markKey, item = DEFINITION) => normalizeIdentity({
  itemKey: item.itemKey, itemInstanceId: item.itemInstanceId, viewKey, markKey
});

describe('normalizeIdentity and sameIdentity', () => {
  it('keep the item, the view and the mark, and refuse an identity without them', () => {
    expect(normalizeIdentity({ itemKey: 'k80', itemInstanceId: '80', viewKey: 'distribution', markKey: '2' }))
      .toEqual({ itemKey: 'k80', itemInstanceId: 80, viewKey: 'distribution', markKey: '2' });
    expect(normalizeIdentity({ itemKey: 'k80', viewKey: 'distribution' })).toBeNull();
    expect(normalizeIdentity({ itemKey: 'k80', markKey: '2' })).toBeNull();
    expect(normalizeIdentity(null)).toBeNull();
  });

  it('compare the item, the view and the mark', () => {
    expect(sameIdentity(identity('distribution', '2'), identity('distribution', '2'))).toBe(true);
    expect(sameIdentity(identity('distribution', '2'), identity('distribution', '3'))).toBe(false);
    expect(sameIdentity(identity('distribution', '2'), identity('groups', '2'))).toBe(false);
    expect(sameIdentity(identity('distribution', '2'), identity('distribution', '2', { ...DEFINITION, itemKey: 'k81' }))).toBe(false);
    // Items without a key compare by instance.
    const keyless = { number: 1, itemKey: null, itemInstanceId: 80 };
    expect(sameIdentity(identity('distribution', '2', keyless), identity('distribution', '2', { ...keyless, itemInstanceId: 81 }))).toBe(false);
    expect(sameIdentity(null, identity('distribution', '2'))).toBe(false);
  });
});

describe('resolveSelection', () => {
  it('gives a point\'s label and participants from the current statistics', () => {
    expect(resolveSelection(identity('distribution', '2'), results(), t))
      .toEqual({ ...identity('distribution', '2'), label: 'I1 · 2', participantIds: [1, 2] });
    expect(resolveSelection(identity('distribution', '3'), results(), t).participantIds).toEqual([]);
  });

  it('gives a group\'s members, and those of a group at a point', () => {
    expect(resolveSelection(identity('groups', 'group:9'), results(), t)).toMatchObject({ label: 'I1 · Grupo 2', participantIds: [3] });
    expect(resolveSelection(identity('groups', 'group:7:2'), results(), t)).toMatchObject({ label: 'I1 · Grupo 1 · 2', participantIds: [1, 2] });
    // Nobody of the group at that point yet.
    expect(resolveSelection(identity('groups', 'group:7:3'), results(), t)).toMatchObject({ label: 'I1 · Grupo 1 · 3', participantIds: [] });
  });

  it('finds an item by its key, which a correction keeps', () => {
    const corrected = results(STATISTICS, { ...DEFINITION, itemInstanceId: 95 });
    expect(resolveSelection(identity('distribution', '2'), corrected, t)).toMatchObject({ participantIds: [1, 2] });
  });

  it('is null once the item, the view or the mark is gone', () => {
    const shorter = { ...STATISTICS, distribution: STATISTICS.distribution.slice(0, 2) };
    expect(resolveSelection(identity('distribution', '3'), results(shorter), t)).toBeNull();
    expect(resolveSelection(identity('groups', 'group:7:3'), results(shorter), t)).toBeNull();
    expect(resolveSelection(identity('groups', 'group:8'), results(), t)).toBeNull();
    expect(resolveSelection(identity('groups', 'other'), results(), t)).toBeNull();
    expect(resolveSelection(identity('answers', '1'), results(), t)).toBeNull();
    expect(resolveSelection(identity('distribution', '2', { ...DEFINITION, itemKey: 'k99' }), results(), t)).toBeNull();
    expect(resolveSelection(null, results(), t)).toBeNull();
  });
});
