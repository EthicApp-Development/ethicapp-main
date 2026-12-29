// The item types the design editor can add, each with the builder of a new
// item (#1552, epic #1505). The builders are the common templates the
// AngularJS editor and the create page use (common/modules/design-templates/).
// Rankable list, open response and multiple choice join here with the epics
// of roadmap #1294 that make them available.
import {
  SEMANTIC_DIFFERENTIAL_TYPE,
  newSemanticDifferentialItem
} from '@ethicapp/common/design-templates/sd.template.js';

// A new item of each type, with a new key. A semantic differential question
// starts as the AngularJS editor's "Agregar pregunta" makes it.
const ITEM_BUILDERS = Object.freeze({
  [SEMANTIC_DIFFERENTIAL_TYPE]: () => newSemanticDifferentialItem()
});

/** The item types the editor can add, in the order the type picker lists them. */
export const ADDABLE_ITEM_TYPES = Object.freeze(Object.keys(ITEM_BUILDERS));

export function isAddableItemType(type) {
  return typeof type === 'string' && Object.hasOwn(ITEM_BUILDERS, type);
}

/**
 * A new item of the type, with a new key, or null for a type the editor
 * cannot add.
 * @param {string} type
 * @returns {{ key: string, type: string, definitionSchema: string, definition: object }|null}
 */
export function newItemOfType(type) {
  return isAddableItemType(type) ? ITEM_BUILDERS[type]() : null;
}
