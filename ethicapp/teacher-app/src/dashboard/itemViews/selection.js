// The selection an item view takes part in (#1532, #1533). A view hands
// `onSelect({ itemKey, markKey })` the key of the mark the teacher clicked;
// the panel adds the item and the view, and the dashboard keeps that
// identity and asks the view's `mark()` (registry.js) for the label and the
// participants on each render. The label names the item and the mark,
// "I1 · 3".

/**
 * The label of a mark of an item: its short code and the mark's own text.
 * @param {(key: string, params?: object) => string} t
 * @param {{ number: number }} definition A phaseItems() entry.
 * @param {string} mark
 */
export function selectionLabel(t, definition, mark) {
  return `${t('dashboard_item_short', { number: definition.number })} · ${mark}`;
}

/**
 * Whether `selection`, the one the panel hands its view (null when it is
 * another item's or another view's), is the mark `markKey` of `definition`.
 */
export function isSelected(selection, definition, markKey) {
  return Boolean(selection) && selection.itemKey === (definition.itemKey ?? null) && selection.markKey === markKey;
}

/**
 * Whether a selection, `{ itemKey, itemInstanceId }`, is of `item`, a
 * phaseItems() entry: by its key, which a correction keeps, or by its
 * instance for an item without a key.
 */
export function isSelectionOf(selection, item) {
  if (!selection || !item) {
    return false;
  }
  const itemKey = item.itemKey ?? null;
  return itemKey !== null
    ? selection.itemKey === itemKey
    : selection.itemKey === null && Number(selection.itemInstanceId) === Number(item.itemInstanceId);
}
