/**
 * Which renderer shows an item of a phase to the participant (#1377, epic
 * #1364). A phase lists its item instances in order and may mix item types
 * (decision J); each item is shown by the renderer of its type, and only for
 * the definition schemas that renderer reads. Any other item, such as one of
 * a type the server registers but this version of the app does not render,
 * gets the unavailable-item notice, so the phase's other items still show.
 *
 * Every function here is pure. Each app maps the renderer ids to its own
 * components: the student app's PhaseView.jsx to the views that keep drafts
 * and submit, the design editor's participant preview to views that only
 * show (#1551).
 */
import { SEMANTIC_DIFFERENTIAL_ITEM_TYPE } from './semanticDifferentialAnswer.js';
import { itemInstanceIdOf, phaseItems } from './phaseItems.js';

export const ITEM_RENDERERS = Object.freeze({
  semanticDifferential: 'semantic-differential'
});

// The renderer of each item type, with the definition schemas it reads.
const RENDERERS_BY_ITEM_TYPE = new Map([
  [SEMANTIC_DIFFERENTIAL_ITEM_TYPE, {
    renderer: ITEM_RENDERERS.semanticDifferential,
    definitionSchemas: new Set(['semantic-differential/v1'])
  }]
]);

/**
 * The renderer of an item, or null when the app cannot show it: an unknown
 * type, or a definition schema its type's renderer does not read.
 * @param {{ itemType?: string, definitionSchema?: string }|null|undefined} item
 * @returns {string|null}
 */
export function resolveItemRenderer(item) {
  const entry = typeof item?.itemType === 'string' ? RENDERERS_BY_ITEM_TYPE.get(item.itemType) : undefined;
  if (!entry || !entry.definitionSchemas.has(item?.definitionSchema)) {
    return null;
  }
  return entry.renderer;
}

/**
 * The views of a phase's items, in the phase's order: each with its item,
 * its item instance id (the React key) and its renderer, null for the
 * unavailable-item notice. `first` marks the first item, which carries the
 * phase's chat button.
 * @param {{ tasks?: Array<object> }|null|undefined} phase
 * @returns {Array<{ item: object, itemInstanceId: number, renderer: string|null, first: boolean }>}
 */
export function phaseItemViews(phase) {
  return phaseItems(phase).map((item, index) => ({
    item,
    itemInstanceId: itemInstanceIdOf(item),
    renderer: resolveItemRenderer(item),
    first: index === 0
  }));
}
