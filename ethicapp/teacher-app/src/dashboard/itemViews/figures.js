// How the item panels write their figures (#1532): two decimals, as the
// response table's group rows write a mean and a coefficient of variation
// (dashboard/itemViews/dashboardItemViews.js `groupFigures`), so the panels and the
// table show the same numbers.

/** A figure to two decimals, or "-" without one. */
export function figure(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '-';
}

