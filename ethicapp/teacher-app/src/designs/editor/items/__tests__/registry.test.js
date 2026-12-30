import { describe, expect, it } from 'vitest';
import { newSemanticDifferentialItem } from '@ethicapp/common/design-templates/sd.template.js';
import esCL from '@ethicapp/teacher-locales/es_CL.json';
import enUS from '@ethicapp/teacher-locales/en_US.json';
import { ADDABLE_ITEM_TYPES } from '../../../model/index.js';
import {
  ITEM_TYPES,
  itemEditorOf,
  itemTypeEntry,
  itemTypeLabel,
  outlineSummary,
  participantRendererOf
} from '../registry.js';
import SemanticDifferentialCard from '../semanticDifferential/SemanticDifferentialCard.jsx';
import SemanticDifferentialInspector from '../semanticDifferential/SemanticDifferentialInspector.jsx';

const RANKABLE_LIST = Object.freeze({
  key: 'rl1',
  type: 'rankable-list',
  definitionSchema: 'rankable-list/v1',
  definition: { q_text: 'Order them', elements: [] }
});

describe('item type registry (#1558)', () => {
  it('lists the picker\'s types, available exactly when the model can add them', () => {
    expect(ITEM_TYPES.map((entry) => entry.type))
      .toEqual(['semantic-differential', 'rankable-list', 'open-response', 'multiple-choice']);
    expect(ITEM_TYPES.filter((entry) => entry.available).map((entry) => entry.type)).toEqual([...ADDABLE_ITEM_TYPES]);
    expect(ITEM_TYPES.filter((entry) => !entry.available).every((entry) => entry.newItem === null)).toBe(true);
  });

  it('names every type in both locales', () => {
    for (const entry of ITEM_TYPES) {
      for (const catalog of [esCL, enUS]) {
        expect(catalog[entry.labelKey], entry.labelKey).toEqual(expect.any(String));
        expect(catalog[entry.descriptionKey], entry.descriptionKey).toEqual(expect.any(String));
      }
    }
    expect(itemTypeLabel('custom-type')).toEqual({ labelKey: 'design_editor_item_type_other', icon: 'fa-regular fa-square' });
  });

  it('gives semantic differential its schema, card, inspector, new item and participant renderer', () => {
    const entry = itemTypeEntry('semantic-differential');
    expect(entry.definitionSchema).toBe('semantic-differential/v1');
    expect(entry.card).toBe(SemanticDifferentialCard);
    expect(entry.inspector).toBe(SemanticDifferentialInspector);
    expect(entry.participantRenderer).toBe('semantic-differential');

    const item = entry.newItem();
    const template = newSemanticDifferentialItem();
    expect({ ...item, key: 'k' }).toEqual({ ...template, key: 'k' });
    expect(item.key).not.toBe(template.key);
  });

  it('edits only available types with their own definition schema', () => {
    const sd = newSemanticDifferentialItem({ q_text: 'Q' });
    expect(itemEditorOf(sd)).toBe(itemTypeEntry('semantic-differential'));
    expect(itemEditorOf({ ...sd, definitionSchema: 'semantic-differential/v2' })).toBeNull();
    expect(itemEditorOf({ ...sd, definition: null })).toBeNull();
    expect(itemEditorOf(RANKABLE_LIST)).toBeNull();
    expect(itemEditorOf({ ...sd, type: 'custom-type' })).toBeNull();
    expect(itemTypeEntry('rankable-list').definitionSchema).toBe('rankable-list/v1');
  });

  it('summarizes an item by its text, whatever its type', () => {
    expect(outlineSummary(newSemanticDifferentialItem({ q_text: '**Should** Ana  report?', q_text_content_type: 'text/markdown' })))
      .toBe('Should Ana report?');
    expect(outlineSummary(RANKABLE_LIST)).toBe('Order them');
    expect(outlineSummary({ type: 'custom-type', definition: {} })).toBe('');
  });

  it('names the participant renderer of an item, null for one the participant apps cannot show', () => {
    expect(participantRendererOf(newSemanticDifferentialItem())).toBe('semantic-differential');
    expect(participantRendererOf(RANKABLE_LIST)).toBeNull();
    expect(participantRendererOf({ ...newSemanticDifferentialItem(), definitionSchema: 'semantic-differential/v2' })).toBeNull();
  });
});
