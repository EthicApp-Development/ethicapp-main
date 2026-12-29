// The selection an item view hands to `onSelect` (#1532), which the dashboard
// keeps as `{ itemKey, label, participantIds }` (#1533): the label names the
// item and the mark, "I1 · 3", and tells which mark of the item is selected.

/**
 * The label of a mark of an item: its short code and the mark's own text.
 * @param {(key: string, params?: object) => string} t
 * @param {{ number: number }} definition A phaseItems() entry.
 * @param {string} mark
 */
export function selectionLabel(t, definition, mark) {
  return `${t('dashboard_item_short', { number: definition.number })} · ${mark}`;
}

/** Whether `selection` is the mark of `definition` labelled `label`. */
export function isSelected(selection, definition, label) {
  return Boolean(selection) && selection.itemKey === definition.itemKey && selection.label === label;
}
