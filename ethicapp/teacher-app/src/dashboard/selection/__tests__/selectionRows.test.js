import { describe, expect, it } from 'vitest';
import { normalizeSelection, sameSelection, selectedNames, selectedRows } from '../selectionRows.js';

const ROWS = Object.freeze([
  { userId: 1, userName: 'Ana', groupNumber: 1 },
  { userId: 2, userName: 'Beto', groupNumber: 1 },
  { groupStatistics: true, groupId: 7, groupNumber: 1, groupName: 'Grupo 1' },
  { userId: 3, userName: 'Carla', groupNumber: 2 }
]);

describe('normalizeSelection', () => {
  it('keeps valid participant ids once each', () => {
    expect(normalizeSelection({ itemKey: 'k80', label: 'I1 · 2', participantIds: [2, '1', 2, 0, -1, 'x', 1.5] }))
      .toEqual({ itemKey: 'k80', label: 'I1 · 2', participantIds: [2, 1] });
  });

  it('takes a set, and a selection of nobody', () => {
    expect(normalizeSelection({ itemKey: 'k80', label: 'I1 · 3', participantIds: new Set([4]) }).participantIds).toEqual([4]);
    expect(normalizeSelection({ itemKey: 'k80', label: 'I1 · 1' }).participantIds).toEqual([]);
  });

  it('refuses a selection without a label', () => {
    expect(normalizeSelection(null)).toBeNull();
    expect(normalizeSelection({ itemKey: 'k80', label: '', participantIds: [1] })).toBeNull();
  });
});

describe('sameSelection', () => {
  it('compares the item and the mark, not the participants', () => {
    const selection = { itemKey: 'k80', label: 'I1 · 2', participantIds: [1, 2] };
    expect(sameSelection(selection, { itemKey: 'k80', label: 'I1 · 2', participantIds: [1] })).toBe(true);
    expect(sameSelection(selection, { itemKey: 'k80', label: 'I1 · 4', participantIds: [1, 2] })).toBe(false);
    expect(sameSelection(selection, { itemKey: 'k81', label: 'I1 · 2', participantIds: [1, 2] })).toBe(false);
    expect(sameSelection(null, selection)).toBe(false);
  });
});

describe('selectedRows and selectedNames', () => {
  it('pick the selected participants\' rows in the table\'s order, without group rows', () => {
    expect(selectedRows(ROWS, new Set([3, 1, 7])).map((row) => row.userName)).toEqual(['Ana', 'Carla']);
    expect(selectedRows(null, new Set([1]))).toEqual([]);
  });

  it('name each member with their group in a team phase', () => {
    expect(selectedNames(ROWS, new Set([2, 3]), { team: true, groupLabel: 'Grupo' })).toEqual(['Beto (Grupo 1)', 'Carla (Grupo 2)']);
    expect(selectedNames(ROWS, new Set([2, 3]), { team: false, groupLabel: 'Grupo' })).toEqual(['Beto', 'Carla']);
  });
});
