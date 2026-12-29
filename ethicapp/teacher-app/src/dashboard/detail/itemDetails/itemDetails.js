// The response detail of each item type (#1531, epic #1502): the React
// counterpart of the AngularJS dashboard's item detail templates, removed in
// #1535. Each component takes `{ item, answers, named }`:
//
// - `item`: a phaseItems() entry;
// - `answers`: `[{ key, name, value, comment }]`, one per participant shown
//   (one in a participant's panel, one per member in a group's), as the
//   item's type reads a response (dashboardItemViews.js `answer`);
// - `named`: whether each answer shows its `name`.
//
// A type without a component here, or that the dashboard cannot show
// (`item.available` false), gets UnavailableItemDetail.
import { SEMANTIC_DIFFERENTIAL_TYPE } from '@ethicapp/common/design-templates/sd.template.js';
import SemanticDifferentialDetail from './SemanticDifferentialDetail.jsx';
import UnavailableItemDetail from './UnavailableItemDetail.jsx';

export const ITEM_DETAILS = Object.freeze({
  [SEMANTIC_DIFFERENTIAL_TYPE]: SemanticDifferentialDetail
});

/** The detail component of a phaseItems() entry, or the fallback. */
export function itemDetailComponent(item) {
  if (item?.available === false || typeof item?.itemType !== 'string' || !Object.hasOwn(ITEM_DETAILS, item.itemType)) {
    return UnavailableItemDetail;
  }
  return ITEM_DETAILS[item.itemType];
}
