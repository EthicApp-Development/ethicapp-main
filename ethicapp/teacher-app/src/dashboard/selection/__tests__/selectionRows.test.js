import { describe, expect, it } from 'vitest';
import { selectedNames, selectedRows } from '../selectionRows.js';

const ROWS = Object.freeze([
  { userId: 1, userName: 'Ana', groupNumber: 1 },
  { userId: 2, userName: 'Beto', groupNumber: 1 },
  { groupStatistics: true, groupId: 7, groupNumber: 1, groupName: 'Grupo 1' },
  { userId: 3, userName: 'Carla', groupNumber: 2 }
]);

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
