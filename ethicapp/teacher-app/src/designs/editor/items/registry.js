// The design editor's item types (#1558, epic #1505): for each type, its
// definition schema, its name, icon and one line on what the participant
// does, whether the editor can add and edit it, the card and inspector tab
// that edit it (docs/design/design-editor/, "What goes in the card and what
// goes in the inspector"), its outline summary, and the participant renderer
// of frontend-shared/participant-items/ that the preview (#1560) shows it
// with.
//
// The server's registry (backend/services/item-types/registry.js) decides
// what may be saved and launched; this one decides what the editor offers.
// A type is available here when the model can add it
// (model/itemTemplates.js), which is when the server's entry is available.
// The others are listed in the type picker as "coming soon"; an item of one
// of them, or of a type or definition schema not listed, shows as a
// read-only card (UnsupportedItem.jsx) and is saved unchanged. Rankable
// list, open response and multiple choice get their card and inspector with
// their epics of roadmap #1294.
import { SEMANTIC_DIFFERENTIAL_TYPE } from '@ethicapp/common/design-templates/sd.template.js';
import { ITEM_RENDERERS, resolveItemRenderer } from '@ethicapp/shared/participant-items/itemRenderers.js';
import { isAddableItemType, itemLabel, newItemOfType } from '../../model/index.js';
import SemanticDifferentialCard from './semanticDifferential/SemanticDifferentialCard.jsx';
import SemanticDifferentialInspector from './semanticDifferential/SemanticDifferentialInspector.jsx';

function entry(fields) {
  const available = isAddableItemType(fields.type);
  return Object.freeze({
    card: null,
    inspector: null,
    participantRenderer: null,
    outlineSummary: itemLabel,
    ...fields,
    available,
    newItem: available ? () => newItemOfType(fields.type) : null
  });
}

/** The item types, in the order the type picker lists them. */
export const ITEM_TYPES = Object.freeze([
  entry({
    type: SEMANTIC_DIFFERENTIAL_TYPE,
    definitionSchema: 'semantic-differential/v1',
    labelKey: 'design_editor_item_type_semantic_differential',
    descriptionKey: 'design_editor_item_type_semantic_differential_description',
    icon: 'fa-solid fa-arrows-left-right',
    card: SemanticDifferentialCard,
    inspector: SemanticDifferentialInspector,
    participantRenderer: ITEM_RENDERERS.semanticDifferential
  }),
  entry({
    type: 'rankable-list',
    definitionSchema: 'rankable-list/v1',
    labelKey: 'design_editor_item_type_rankable_list',
    descriptionKey: 'design_editor_item_type_rankable_list_description',
    icon: 'fa-solid fa-list-ol'
  }),
  entry({
    type: 'open-response',
    definitionSchema: null,
    labelKey: 'design_editor_item_type_open_response',
    descriptionKey: 'design_editor_item_type_open_response_description',
    icon: 'fa-solid fa-paragraph'
  }),
  entry({
    type: 'multiple-choice',
    definitionSchema: null,
    labelKey: 'design_editor_item_type_multiple_choice',
    descriptionKey: 'design_editor_item_type_multiple_choice_description',
    icon: 'fa-regular fa-circle-dot'
  })
]);

const BY_TYPE = new Map(ITEM_TYPES.map((itemType) => [itemType.type, itemType]));

// A type the editor does not list: a generic name, nothing to edit.
const OTHER_TYPE = entry({
  type: null,
  definitionSchema: null,
  labelKey: 'design_editor_item_type_other',
  descriptionKey: null,
  icon: 'fa-regular fa-square'
});

/**
 * The entry of the type; a type the editor does not list gets a generic one
 * (`type` null, not available).
 * @param {unknown} type
 */
export function itemTypeEntry(type) {
  return (typeof type === 'string' && BY_TYPE.get(type)) || OTHER_TYPE;
}

/**
 * The translation key of the type's name and its Font Awesome classes: the
 * type tag of the question cards and the icon of the outline's rows.
 * @param {unknown} type
 * @returns {{ labelKey: string, icon: string }}
 */
export function itemTypeLabel(type) {
  const { labelKey, icon } = itemTypeEntry(type);
  return { labelKey, icon };
}

/**
 * The entry that edits the item, or null when the editor cannot edit it: a
 * type that is not available, or a definition schema other than its type's.
 * @param {{ type?: unknown, definitionSchema?: unknown, definition?: unknown }} item
 */
export function itemEditorOf(item) {
  const found = itemTypeEntry(item?.type);
  const definition = item?.definition;
  const editable = found.available && found.card && found.inspector
    && item.definitionSchema === found.definitionSchema
    && definition !== null && typeof definition === 'object' && !Array.isArray(definition);
  return editable ? found : null;
}

/**
 * The item's one-line summary in the outline and on a closed card; empty
 * when it has no text.
 * @returns {string}
 */
export function outlineSummary(item) {
  return itemTypeEntry(item?.type).outlineSummary(item);
}

/**
 * The renderer id (ITEM_RENDERERS of frontend-shared/participant-items/)
 * that shows the item to the participant, or null for the unavailable-item
 * notice: what the participant preview (#1560) maps to its views.
 * @returns {string|null}
 */
export function participantRendererOf(item) {
  return resolveItemRenderer({ itemType: item?.type, definitionSchema: item?.definitionSchema });
}
