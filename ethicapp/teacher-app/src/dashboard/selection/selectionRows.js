// The selection from the item panels (#1533, epic #1502) as plain data:
// `{ itemKey, label, participantIds }`, what a view hands to `onSelect`
// (itemViews/selection.js), and the table rows it picks.
import { isParticipantRow } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { participantId } from '@ethicapp/teacher-helpers/hidden-names.js';
import { isSelected } from '../itemViews/selection.js';

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * A view's selection as the dashboard keeps it, its participant ids valid
 * and once each, or null when it names no mark.
 * @param {{ itemKey?: string|null, label?: string, participantIds?: Iterable<unknown> }|null} selection
 * @returns {{ itemKey: string|null, label: string, participantIds: number[] }|null}
 */
export function normalizeSelection(selection) {
  if (!selection || typeof selection.label !== 'string' || selection.label === '') {
    return null;
  }
  const ids = [...(selection.participantIds ?? [])].map(positiveId).filter((id) => id !== null);
  return {
    itemKey: selection.itemKey ?? null,
    label: selection.label,
    participantIds: [...new Set(ids)]
  };
}

/** Whether two selections are the same mark of the same item. */
export function sameSelection(left, right) {
  return Boolean(right) && isSelected(left, { itemKey: right.itemKey }, right.label);
}

/**
 * The participants' rows among `rows` whose participant is in `ids`, in the
 * rows' order; group rows are left out.
 * @param {Array<object>} rows A phase's table rows.
 * @param {Set<number>} ids
 */
export function selectedRows(rows, ids) {
  return (Array.isArray(rows) ? rows : []).filter((row) => isParticipantRow(row) && ids.has(participantId(row)));
}

/**
 * The names of the selected participants as the table shows them, in its
 * order: `rows` are the rows from useHiddenNames() `displayRows`, so hidden
 * names give pseudonyms. In a team phase each name carries its group,
 * since the members' letters repeat from one group to the next.
 * @param {Array<object>} rows
 * @param {Set<number>} ids
 * @param {{ team: boolean, groupLabel: string }} options
 */
export function selectedNames(rows, ids, { team, groupLabel }) {
  return selectedRows(rows, ids).map((row) => (
    team && row.groupNumber !== null && row.groupNumber !== undefined
      ? `${row.userName} (${groupLabel} ${row.groupNumber})`
      : row.userName
  ));
}
