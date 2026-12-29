// The name and icon of each item type in the editor (#1555, epic #1505): the
// type tag of the question cards and the icon of the outline's question rows.
// Sub-issue 10 (#1558) adds the item type registry of this folder, which
// takes these over with each type's card, inspector tab and outline summary.

const ITEM_TYPE_LABELS = Object.freeze({
  'semantic-differential': {
    labelKey: 'design_editor_item_type_semantic_differential',
    icon: 'fa-solid fa-arrows-left-right'
  },
  'rankable-list': {
    labelKey: 'design_editor_item_type_rankable_list',
    icon: 'fa-solid fa-list-ol'
  },
  'open-response': {
    labelKey: 'design_editor_item_type_open_response',
    icon: 'fa-solid fa-paragraph'
  }
});

const OTHER_TYPE = Object.freeze({
  labelKey: 'design_editor_item_type_other',
  icon: 'fa-regular fa-square'
});

/**
 * The translation key of the type's name and its Font Awesome classes; a
 * type the editor does not know gets a generic name.
 * @param {string} type
 * @returns {{ labelKey: string, icon: string }}
 */
export function itemTypeLabel(type) {
  return typeof type === 'string' && Object.hasOwn(ITEM_TYPE_LABELS, type) ? ITEM_TYPE_LABELS[type] : OTHER_TYPE;
}
