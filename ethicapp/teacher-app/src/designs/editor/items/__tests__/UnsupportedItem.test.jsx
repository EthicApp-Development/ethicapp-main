import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDesignDocument, newPhase } from '@ethicapp/common/design-templates/design-v2.template.js';
import { installMatchMedia } from '../../../../dashboard/page/__tests__/fakeMatchMedia.js';
import { designEntry, renderEditor, sdItem, SPANISH } from '../../__tests__/editorTestSupport.jsx';
import { saveFieldsOf } from '../../editorStore.js';

// A question of a type this editor cannot edit (#1558): a converted
// ranking's rankable list, which the server registers but does not make
// available yet. It shows read-only and is saved unchanged.

const NOTICE = 'This editor cannot edit questions of this type yet. The question is saved as it is, and you can move or delete it.';

function rankableList() {
  return {
    key: 'rankable0001',
    type: 'rankable-list',
    definitionSchema: 'rankable-list/v1',
    definition: {
      q_text: 'Order the people by **responsibility**',
      q_text_content_type: 'text/markdown',
      elements: [{ key: 'el1', text: 'Ana' }, { key: 'el2', text: 'Tomás' }],
      justification: { mode: 'none' }
    }
  };
}

function mixedDesign() {
  const sd = sdItem('Should Ana report her colleague?');
  const ranking = rankableList();
  const phase = newPhase({ items: [sd, ranking] });
  return { document: newDesignDocument('Mixed', [phase]), keys: { p1: phase.key, sd: sd.key, ranking: ranking.key } };
}

describe('a question this editor cannot edit (#1558)', () => {
  beforeEach(() => {
    installMatchMedia(1920);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens read-only with a notice, in the card and in the inspector', async () => {
    const { document, keys } = mixedDesign();
    const { store } = await renderEditor({ entry: designEntry(document, { available: false }) });
    act(() => store.selectItem(keys.ranking));

    const card = within(screen.getByRole('article', { name: 'I2' }));
    expect(card.getByText('Rankable list')).toBeInTheDocument();
    expect(card.getByText('responsibility').tagName).toBe('STRONG');
    expect(card.getByRole('note')).toHaveTextContent(NOTICE);
    expect(card.queryByRole('textbox')).toBeNull();

    const inspector = within(screen.getByRole('tabpanel'));
    expect(inspector.getByText('I2 · Rankable list')).toBeInTheDocument();
    expect(inspector.getByRole('note')).toHaveTextContent(NOTICE);
    expect(inspector.queryByRole('checkbox')).toBeNull();
  });

  it('keeps the question unchanged while the rest of the design is edited', async () => {
    const user = userEvent.setup();
    const { document, keys } = mixedDesign();
    const stored = structuredClone(document.phases[0].items[1]);
    const { store } = await renderEditor({ entry: designEntry(document, { available: false }) });
    act(() => store.selectItem(keys.sd));

    await user.type(within(screen.getByRole('article', { name: 'I1' })).getByRole('textbox', { name: 'Left pole' }), 'Never');
    act(() => store.moveItem(keys.ranking, 0));

    const { design } = saveFieldsOf(store.getState().history.present, store.getState().contentRevision);
    expect(design.phases[0].items.map((item) => item.key)).toEqual([keys.ranking, keys.sd]);
    expect(design.phases[0].items[0]).toEqual(stored);
    expect(design.phases[0].items[1].definition.l_pole).toBe('Never');
  });

  it('shows an unknown type with a generic name, in Spanish', async () => {
    const custom = { key: 'custom00001', type: 'custom-type', definitionSchema: 'custom-type/v1', definition: {} };
    const phase = newPhase({ items: [custom] });
    const { store } = await renderEditor({
      entry: designEntry(newDesignDocument('Custom', [phase]), { available: false }),
      i18n: SPANISH
    });
    act(() => store.selectItem(custom.key));

    const card = within(screen.getByRole('article', { name: 'Í1' }));
    expect(card.getByText('Otro tipo de pregunta')).toBeInTheDocument();
    expect(card.getByRole('note')).toHaveTextContent('Este editor todavía no edita preguntas de este tipo.');
  });
});
