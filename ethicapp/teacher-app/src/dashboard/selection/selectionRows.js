// The table rows the selection from the item panels picks (#1533, epic
// #1502), and their names for the chip.
import { isParticipantRow } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { participantId } from '@ethicapp/teacher-helpers/hidden-names.js';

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
