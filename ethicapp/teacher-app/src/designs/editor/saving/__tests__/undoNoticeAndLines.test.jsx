import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { unsavedChanges } from '../../../model/index.js';
import { ENGLISH, loadedStore } from '../../__tests__/editorTestSupport.jsx';
import { useEditorState } from '../../useDesignEditor.js';
import UndoNotice, { UNDO_NOTICE_MS } from '../UndoNotice.jsx';
import { unsavedChangeLines } from '../unsavedChangeLines.js';

function Notice({ store }) {
  const state = useEditorState(store);
  return <UndoNotice store={store} state={state} />;
}

describe('UndoNotice', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('goes away by itself after a few seconds', async () => {
    const { store, keys } = await loadedStore();
    vi.useFakeTimers();
    render(<I18nContext.Provider value={ENGLISH}><Notice store={store} /></I18nContext.Provider>);

    act(() => store.deleteItem(keys.q2));
    expect(screen.getByTestId('design-editor-undo-notice')).toHaveTextContent('I2 deleted from phase 1.');
    act(() => vi.advanceTimersByTime(UNDO_NOTICE_MS - 1));
    expect(screen.getByTestId('design-editor-undo-notice')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByTestId('design-editor-undo-notice')).not.toBeInTheDocument();
  });

  it('is not offered while the editor is read-only', async () => {
    const { store, keys } = await loadedStore();
    render(<I18nContext.Provider value={ENGLISH}><Notice store={store} /></I18nContext.Provider>);
    act(() => {
      store.movePhase(keys.p1, 2);
      store.setReadOnly(true);
    });
    expect(screen.queryByTestId('design-editor-undo-notice')).not.toBeInTheDocument();
  });
});

describe('unsavedChangeLines', () => {
  it('says where texts and settings were edited, once each', async () => {
    const { store, keys } = await loadedStore();
    store.setField(['title'], 'One');
    store.setField(['description'], 'Two');
    store.setField(['phases', keys.p2, 'instructions'], 'Talk');
    store.setField(['phases', keys.p1, 'items', keys.q2, 'definition', 'q_text'], 'Why?');
    store.setField(['phases', keys.p1, 'items', keys.q2, 'definition', 'l_pole'], 'No');
    store.deletePhase(keys.p3);
    store.undo();

    expect(unsavedChangeLines(unsavedChanges(store.getState().history), ENGLISH.t)).toEqual([
      'The design\'s details were edited.',
      'Phase 2 was edited.',
      'I2 of phase 1 was edited.',
      'Phase 3 deleted.',
      'Undone: Phase 3 deleted.'
    ]);
  });
});
