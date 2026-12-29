// The response table's cells by item type (#1529, epic #1502): what a
// participant's row and a group's summary row show under an item's column.
// Each item type declares its two cells as `cell` in the dashboard's item
// view registry (../../itemViews/registry.js, #1532); a type without cells of
// its own gets the plain value, and a type the dashboard cannot show yet says
// so, as the AngularJS tables do.
import { itemCells } from '../../itemViews/registry.js';

/** A participant's answer to `item` (a phaseItems() entry) in their row. */
export function ParticipantItemCell({ item, row }) {
  const Cell = itemCells(item).participant;
  return <Cell item={item} row={row} />;
}

/** A group's figures for `item` (a phaseItems() entry) in its summary row. */
export function GroupItemCell({ item, row }) {
  const Cell = itemCells(item).group;
  return <Cell item={item} row={row} />;
}
