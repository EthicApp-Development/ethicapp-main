// The semantic differential's cell in a group's summary row (#1529, moved
// here by #1532). The row carries the group's figures as `averageR<n>` and
// `cvR<n>`, from the item type's statistics module
// (common/modules/item-statistics/), formatted by the item view's
// `groupFigures()` (dashboard/itemViews/dashboardItemViews.js).

function hasValue(value) {
  return value !== null && value !== undefined && value !== '';
}

/**
 * A group's mean and coefficient of variation over its members' answers,
 * "A: 3.00" and "CV: 0.33" (two decimals); nothing before any member
 * answers.
 */
export function MeanAndVariation({ item, row }) {
  const average = row[`averageR${item.number}`];
  const cv = row[`cvR${item.number}`];

  if (!hasValue(average) || average === '-') {
    return null;
  }
  return (
    <>
      <span className="responses-figure">{`A: ${average}`}</span>
      <span className="badge text-bg-success ms-1">{`CV: ${cv ?? '-'}`}</span>
    </>
  );
}
