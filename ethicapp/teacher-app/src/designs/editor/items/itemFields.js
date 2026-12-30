// Where an item's fields are in the design (#1558): the model's paths by
// key (src/designs/model/fieldOperations.js), and the item as the store
// holds it now, for edits that read the current definition.
import { findItem } from '../../model/index.js';

/** The model's path of a field of the item's definition. */
export function definitionPath(phaseKey, itemKey, field) {
  const path = ['phases', phaseKey, 'items', itemKey, 'definition'];
  return field === undefined ? path : [...path, field];
}

/** The item's definition as the store holds it now, or null when it is gone. */
export function currentDefinition(store, itemKey) {
  return findItem(store.getState().document, itemKey)?.item.definition ?? null;
}

/** The id under which a field reports a typing problem to the store. */
export function typingProblemId(itemKey, field) {
  return `${itemKey}:${field}`;
}
