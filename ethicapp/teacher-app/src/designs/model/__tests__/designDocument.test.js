// @vitest-environment node
// Reading a design by keys (#1552).
import { describe, expect, it } from 'vitest';
import { ITEM_LABEL_LENGTH, findItem, findPhase, isDesignDocument, itemLabel } from '../designDocument.js';
import { sampleDesign } from './modelTestSupport.js';

describe('designDocument', () => {
  it('finds phases and items by key, with the numbers the editor shows', () => {
    const { document, keys } = sampleDesign();

    expect(findPhase(document, keys.p3)).toMatchObject({ phaseIndex: 2, phaseNumber: 3 });
    expect(findItem(document, keys.r1)).toMatchObject({ itemIndex: 1, itemNumber: 2, phaseNumber: 2 });
    expect(findPhase(document, keys.q1)).toBeNull();
    expect(findItem(document, keys.p1)).toBeNull();
    expect(isDesignDocument(document)).toBe(true);
    expect(isDesignDocument({ schemaVersion: 'ethicapp-design/v1', phases: [] })).toBe(false);
  });

  it('labels an item with a one-line excerpt of its question', () => {
    const long = 'word '.repeat(40);

    expect(itemLabel({ definition: { q_text: '**Bold**\n\nand more', q_text_content_type: 'text/markdown' } }))
      .toBe('Bold and more');
    expect(itemLabel({ definition: { q_text: long } })).toHaveLength(ITEM_LABEL_LENGTH);
    expect(itemLabel({ definition: { q_text: long } }).endsWith('…')).toBe(true);
    expect(itemLabel({ definition: {} })).toBe('');
  });
});
