import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '../../../../dashboard/page/__tests__/fakeMatchMedia.js';
import { itemKeys, renderEditor, SPANISH } from '../../__tests__/editorTestSupport.jsx';

// "Agregar pregunta" and the picker of item types (#1558, frame C).

function picker() {
  return screen.getByRole('group', { name: 'Question type' });
}

function option(name) {
  return within(picker()).getByRole('button', { name });
}

describe('item type picker (#1558)', () => {
  beforeEach(() => {
    installMatchMedia(1920);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('offers every type, and only the available ones can be chosen', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    const toggle = screen.getByRole('button', { name: 'Add question' });

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(picker()).getAllByRole('button').map((button) => button.textContent)).toEqual([
      expect.stringContaining('Semantic differential'),
      expect.stringContaining('Rankable list'),
      expect.stringContaining('Open response'),
      expect.stringContaining('Multiple choice')
    ]);
    expect(option('Semantic differential')).not.toHaveAttribute('aria-disabled');
    expect(option('Semantic differential')).toHaveFocus();
    expect(option('Semantic differential')).toHaveAccessibleDescription(/pick a point on a scale/u);
    for (const name of ['Rankable list Coming soon', 'Open response Coming soon', 'Multiple choice Coming soon']) {
      expect(option(name)).toHaveAttribute('aria-disabled', 'true');
    }

    await user.click(option('Rankable list Coming soon'));
    expect(itemKeys(store, keys.p1)).toHaveLength(2);
    expect(picker()).toBeInTheDocument();

    await user.click(option('Semantic differential'));
    expect(itemKeys(store, keys.p1)).toHaveLength(3);
    expect(screen.queryByRole('group', { name: 'Question type' })).toBeNull();
    expect(store.getState().selection.itemKey).toBe(itemKeys(store, keys.p1)[2]);
  });

  it('says why a full phase takes no more semantic differential questions', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    act(() => {
      store.addItem(keys.p1, 'semantic-differential');
      store.selectPhase(keys.p1);
    });
    const note = 'A phase can hold at most 3 semantic differential questions. To ask participants more, add another phase.';
    expect(screen.getByText(note)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add question' }));
    expect(option('Semantic differential')).toHaveAttribute('aria-disabled', 'true');
    expect(option('Semantic differential')).toHaveAccessibleDescription(expect.stringContaining(note));

    await user.click(option('Semantic differential'));
    expect(itemKeys(store, keys.p1)).toHaveLength(3);
  });

  it('closes with Escape and goes back to its button', async () => {
    const user = userEvent.setup();
    await renderEditor();
    const toggle = screen.getByRole('button', { name: 'Add question' });

    await user.click(toggle);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Question type' })).toBeNull();
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes on a click outside it', async () => {
    const user = userEvent.setup();
    await renderEditor();

    await user.click(screen.getByRole('button', { name: 'Add question' }));
    await user.click(screen.getByRole('heading', { level: 1 }));
    expect(screen.queryByRole('group', { name: 'Question type' })).toBeNull();
  });

  it('adds nothing while the editor is read-only', async () => {
    const { store } = await renderEditor();
    act(() => store.setReadOnly(true));
    expect(screen.getByRole('button', { name: 'Add question' })).toBeDisabled();
  });

  it('opens in Spanish', async () => {
    const user = userEvent.setup();
    await renderEditor({ i18n: SPANISH });

    await user.click(screen.getByRole('button', { name: 'Agregar pregunta' }));
    const spanishPicker = screen.getByRole('group', { name: 'Tipo de pregunta' });
    expect(within(spanishPicker).getByRole('button', { name: 'Diferencial semántico' })).toBeInTheDocument();
    expect(within(spanishPicker).getByRole('button', { name: 'Opción múltiple Próximamente' }))
      .toHaveAttribute('aria-disabled', 'true');
    expect(within(spanishPicker).getByText('Esc para cerrar')).toBeInTheDocument();
  });
});
