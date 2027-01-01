import { act, createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '../../../dashboard/page/__tests__/fakeMatchMedia.js';
import {
  CASE,
  dataTransfer,
  designEntry,
  itemKeys,
  phaseKeys,
  renderEditor,
  sampleDesign,
  SPANISH
} from './editorTestSupport.jsx';

const PRESERVE_MESSAGE = 'No previous phase has formed groups';

function outline() {
  return screen.getByRole('navigation', { name: 'Structure' });
}

// The outline's phase rows, in order.
function outlineRows() {
  return [...outline().querySelectorAll('.design-editor-outline-phase')];
}

function outlineRow(number) {
  return outlineRows()[number - 1];
}

// The button that selects the phase of an outline row (or of the drawer's).
function phaseButton(row) {
  return row.querySelector('.design-editor-outline-phase-button');
}

function phaseHeading() {
  return screen.getByRole('heading', { level: 2, name: /^Phase \d+ of \d+$/ });
}

async function chooseFromMenu(user, menuLabel, itemLabel) {
  await user.click(screen.getByRole('button', { name: menuLabel }));
  await user.click(within(screen.getByRole('menu', { name: menuLabel })).getByRole('menuitem', { name: itemLabel }));
}

// A drag event at height `clientY`. happy-dom's DragEvent has no
// coordinates, and lays nothing out: every row's box is empty at y = 0, so
// clientY 0 is a row's upper half and 1 its lower half.
function fireDragAt(type, target, transfer, clientY) {
  const event = createEvent[type](target, { dataTransfer: transfer });
  Object.defineProperty(event, 'clientY', { value: clientY });
  fireEvent(target, event);
}

// A drag of `source` (a handle) dropped on the upper (before) or lower
// (after) half of `target` (a row).
function drag(source, target, { after = false } = {}) {
  const transfer = dataTransfer();
  fireEvent.dragStart(source, { dataTransfer: transfer });
  fireDragAt('dragOver', target, transfer, after ? 1 : 0);
  fireDragAt('drop', target, transfer, after ? 1 : 0);
  fireEvent.dragEnd(source, { dataTransfer: transfer });
  return transfer;
}

function grip(row) {
  return row.querySelector('.design-editor-grip');
}

describe('DesignEditor at 1920 px', () => {
  beforeEach(() => {
    installMatchMedia(1920);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the bar, the outline, the selected phase and the inspector', async () => {
    await renderEditor();

    expect(screen.getByRole('link', { name: 'Designs' })).toHaveAttribute('href', '/designs');
    expect(screen.getByRole('heading', { level: 1, name: 'Reporting a colleague' })).toBeInTheDocument();
    expect(outlineRows()).toHaveLength(3);
    expect(within(outlineRow(1)).getByText('10 min')).toBeInTheDocument();
    expect(within(outlineRow(2)).getByText('Team · 3')).toBeInTheDocument();
    expect(within(outlineRow(2)).getByText('AI')).toBeInTheDocument();
    expect(phaseHeading()).toHaveAccessibleName('Phase 1 of 3');
    expect(screen.getByRole('tab', { name: 'Phase' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Question' })).toBeDisabled();
    expect(screen.getByText('Planned duration:')).toBeInTheDocument();
  });

  it('selects a phase from the outline and a question from its list', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();

    await user.click(phaseButton(outlineRow(2)));
    expect(phaseHeading()).toHaveAccessibleName('Phase 2 of 3');

    await user.click(within(outlineRow(2)).getByRole('button', { name: /Did your view change/ }));
    expect(store.getState().selection.itemKey).toBe(keys.q3);
    expect(screen.getByRole('tab', { name: 'Question I1' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: /^I1/, expanded: true })).toBeInTheDocument();
  });

  describe('phase operations from the header', () => {
    it('duplicates, moves up and down', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();

      await user.click(screen.getByRole('button', { name: 'Duplicate phase 1' }));
      const copy = phaseKeys(store)[1];
      expect(phaseKeys(store)).toEqual([keys.p1, copy, keys.p2, keys.p3]);
      expect(phaseHeading()).toHaveAccessibleName('Phase 2 of 4');

      await user.click(screen.getByRole('button', { name: 'Move phase 2 down' }));
      expect(phaseKeys(store)).toEqual([keys.p1, keys.p2, copy, keys.p3]);

      await user.click(screen.getByRole('button', { name: 'Move phase 3 up' }));
      await user.click(screen.getByRole('button', { name: 'Move phase 2 up' }));
      expect(phaseKeys(store)).toEqual([copy, keys.p1, keys.p2, keys.p3]);
      expect(screen.getByRole('button', { name: 'Move phase 1 up' })).toBeDisabled();
    });

    it('deletes after the confirmation, which lists what goes and what changes', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      store.selectPhase(keys.p2);

      await user.click(await screen.findByRole('button', { name: 'Delete phase 2' }));
      const dialog = screen.getByRole('dialog', { name: 'Delete phase 2?' });
      expect(within(dialog).getByText('its instructions and its question (I1 semantic differential);')).toBeInTheDocument();
      expect(within(dialog).getByText('the settings of its AI services (polyadic).')).toBeInTheDocument();
      expect(within(dialog).getByText('phase 3 stops showing the responses of phase 2;')).toBeInTheDocument();
      expect(within(dialog).getByText(/^phase 3 keeps the groups of an earlier team phase/)).toBeInTheDocument();
      expect(within(dialog).getByText('phase 3 becomes phase 2.')).toBeInTheDocument();

      await user.click(within(dialog).getByRole('button', { name: 'Delete phase' }));
      expect(phaseKeys(store)).toEqual([keys.p1, keys.p3]);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('keeps the phase when the confirmation is cancelled', async () => {
      const user = userEvent.setup();
      const { store } = await renderEditor();

      await user.click(screen.getByRole('button', { name: 'Delete phase 1' }));
      const dialog = screen.getByRole('dialog', { name: 'Delete phase 1?' });
      await user.click(within(dialog).getAllByRole('button', { name: 'Cancel' }).at(-1));
      expect(phaseKeys(store)).toHaveLength(3);
    });
  });

  describe('phase operations from the outline menu', () => {
    it('duplicates, moves up and down, and deletes', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();

      await chooseFromMenu(user, 'Phase 2 actions', 'Duplicate phase');
      const copy = phaseKeys(store)[2];
      expect(phaseKeys(store)).toEqual([keys.p1, keys.p2, copy, keys.p3]);

      await chooseFromMenu(user, 'Phase 3 actions', 'Move up');
      expect(phaseKeys(store)).toEqual([keys.p1, copy, keys.p2, keys.p3]);

      await chooseFromMenu(user, 'Phase 1 actions', 'Move down');
      expect(phaseKeys(store)).toEqual([copy, keys.p1, keys.p2, keys.p3]);

      await chooseFromMenu(user, 'Phase 1 actions', 'Delete phase…');
      await user.click(within(screen.getByRole('dialog', { name: 'Delete phase 1?' })).getByRole('button', { name: 'Delete phase' }));
      expect(phaseKeys(store)).toEqual([keys.p1, keys.p2, keys.p3]);
    });

    it('moves a phase to a position', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();

      await chooseFromMenu(user, 'Phase 3 actions', 'Move to position…');
      const dialog = screen.getByRole('dialog', { name: 'Move phase 3' });
      await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Position' }), '1');
      await user.click(within(dialog).getByRole('button', { name: 'Move' }));

      expect(phaseKeys(store)).toEqual([keys.p3, keys.p1, keys.p2]);
    });

    it('works from the keyboard: arrows move between actions and Escape closes it', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      const button = screen.getByRole('button', { name: 'Phase 1 actions' });

      button.focus();
      await user.keyboard('{ArrowDown}');
      expect(screen.getByRole('menuitem', { name: 'Duplicate phase' })).toHaveFocus();
      await user.keyboard('{ArrowDown}');
      // Move up is disabled for the first phase.
      expect(screen.getByRole('menuitem', { name: 'Move down' })).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      expect(button).toHaveFocus();

      await user.keyboard('{Enter}');
      await user.keyboard('{ArrowDown}{Enter}');
      expect(phaseKeys(store)).toEqual([keys.p2, keys.p1, keys.p3]);
    });
  });

  describe('dragging phases in the outline', () => {
    it('drops a phase before or after another', async () => {
      const { store, keys } = await renderEditor();

      const transfer = drag(grip(outlineRow(3)), outlineRow(1));
      expect(transfer.getData('text/plain')).toBe(keys.p3);
      expect(phaseKeys(store)).toEqual([keys.p3, keys.p1, keys.p2]);

      drag(grip(outlineRow(1)), outlineRow(3), { after: true });
      expect(phaseKeys(store)).toEqual([keys.p1, keys.p2, keys.p3]);
    });

    it('changes nothing when dropped where it is', async () => {
      const { store, keys } = await renderEditor();

      drag(grip(outlineRow(2)), outlineRow(3));
      expect(phaseKeys(store)).toEqual([keys.p1, keys.p2, keys.p3]);
    });

    it('marks where the phase goes while it is dragged over a row', async () => {
      await renderEditor();
      const transfer = dataTransfer();

      fireEvent.dragStart(grip(outlineRow(3)), { dataTransfer: transfer });
      fireDragAt('dragOver', outlineRow(1), transfer, 0);
      expect(outlineRow(1)).toHaveAttribute('data-drop', 'before');
      expect(outlineRow(3)).toHaveAttribute('data-dragging', 'true');
      fireEvent.dragEnd(grip(outlineRow(3)), { dataTransfer: transfer });
      expect(outlineRow(1)).not.toHaveAttribute('data-drop');
    });

    it('does not take a question dragged onto a phase row', async () => {
      const { store, keys } = await renderEditor();
      const card = screen.getByRole('article', { name: 'I2' }).closest('li');

      drag(grip(card), outlineRow(3));
      expect(phaseKeys(store)).toEqual([keys.p1, keys.p2, keys.p3]);
      expect(itemKeys(store, keys.p1)).toEqual([keys.q1, keys.q2]);
    });
  });

  describe('question operations', () => {
    it('duplicates and deletes from the card', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();

      await user.click(screen.getByRole('button', { name: 'Duplicate I1' }));
      const copy = itemKeys(store, keys.p1)[1];
      expect(itemKeys(store, keys.p1)).toEqual([keys.q1, copy, keys.q2]);
      expect(screen.getByRole('button', { name: /^I2/, expanded: true })).toBeInTheDocument();
      // The phase holds the most semantic differential questions it may.
      expect(screen.getByRole('button', { name: 'Duplicate I1' })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: 'Delete I2' }));
      expect(itemKeys(store, keys.p1)).toEqual([keys.q1, keys.q2]);
    });

    it('asks before deleting a question the phase\'s agents receive', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      act(() => store.selectPhase(keys.p2));

      await user.click(screen.getByRole('button', { name: 'Delete I1' }));
      const dialog = screen.getByRole('dialog', { name: 'Delete I1?' });
      await user.click(within(dialog).getByRole('button', { name: 'Delete question' }));
      expect(itemKeys(store, keys.p2)).toEqual([]);
      expect(screen.getByText('This phase has no questions yet.')).toBeInTheDocument();
    });

    it('moves from the card menu', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();

      await chooseFromMenu(user, 'More actions for I1', 'Move down');
      expect(itemKeys(store, keys.p1)).toEqual([keys.q2, keys.q1]);

      await chooseFromMenu(user, 'More actions for I2', 'Move up');
      expect(itemKeys(store, keys.p1)).toEqual([keys.q1, keys.q2]);

      await chooseFromMenu(user, 'More actions for I1', 'Move to position…');
      const dialog = screen.getByRole('dialog', { name: 'Move I1' });
      await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Position' }), '2');
      await user.click(within(dialog).getByRole('button', { name: 'Move' }));
      expect(itemKeys(store, keys.p1)).toEqual([keys.q2, keys.q1]);
    });

    it('moves by dragging the card or the outline\'s row, within the phase', async () => {
      const { store, keys } = await renderEditor();
      const card = (code) => screen.getByRole('article', { name: code }).closest('li');

      drag(grip(card('I2')), card('I1'));
      expect(itemKeys(store, keys.p1)).toEqual([keys.q2, keys.q1]);

      const rows = outlineRow(1).querySelectorAll('.design-editor-outline-item');
      drag(grip(rows[0]), rows[1], { after: true });
      expect(itemKeys(store, keys.p1)).toEqual([keys.q1, keys.q2]);
    });

    it('adds a question with "Add question" and a type, and opens it', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      act(() => store.selectPhase(keys.p2));

      await user.click(screen.getByRole('button', { name: 'Add question' }));
      await user.click(screen.getByRole('button', { name: 'Semantic differential' }));
      expect(itemKeys(store, keys.p2)).toHaveLength(2);
      expect(screen.getByRole('button', { name: /^I2/, expanded: true })).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: 'Question I2' })).toHaveAttribute('aria-selected', 'true');
    });
  });

  describe('question cards (#1639)', () => {
    const card = (code) => screen.getByRole('article', { name: code });
    const toggle = (code) => within(card(code)).getByRole('button', { name: new RegExp(`^${code}(?!\\d)`) });

    it('opens every card of the phase on load, with nothing selected', async () => {
      const { store } = await renderEditor();

      for (const code of ['I1', 'I2']) {
        expect(toggle(code)).toHaveAttribute('aria-expanded', 'true');
        expect(within(card(code)).getByRole('textbox', { name: 'Left pole' })).toBeInTheDocument();
      }
      expect(store.getState().selection.itemKey).toBeNull();
      expect(screen.getByRole('tab', { name: 'Phase' })).toHaveAttribute('aria-selected', 'true');
    });

    it('opens every card in Spanish too', async () => {
      await renderEditor({ i18n: SPANISH });

      expect(within(card('Í1')).getByRole('button', { name: /^Í1/ })).toHaveAttribute('aria-expanded', 'true');
      expect(within(card('Í2')).getByRole('button', { name: /^Í2/ })).toHaveAttribute('aria-expanded', 'true');
    });

    it('folds and opens a card from its header, keeping the selection and what was typed', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      act(() => store.selectItem(keys.q1));
      await user.type(within(card('I2')).getByRole('textbox', { name: 'Left pole' }), 'Never');
      act(() => store.selectItem(keys.q1));
      const { history } = store.getState();

      await user.click(toggle('I2'));
      expect(toggle('I2')).toHaveAttribute('aria-expanded', 'false');
      expect(toggle('I2')).not.toHaveAttribute('aria-controls');
      expect(within(card('I2')).queryByRole('textbox', { name: 'Left pole' })).not.toBeInTheDocument();
      expect(within(toggle('I2')).getByText('How serious is the mistake?')).toBeInTheDocument();
      expect(toggle('I1')).toHaveAttribute('aria-expanded', 'true');
      // The click selected the folded card's question; folding did not undo it.
      expect(store.getState().selection.itemKey).toBe(keys.q2);
      expect(store.getState().history).toBe(history);

      act(() => store.selectItem(keys.q1));
      await user.click(toggle('I2'));
      expect(toggle('I2')).toHaveAttribute('aria-expanded', 'true');
      expect(toggle('I2')).toHaveAttribute('aria-controls', card('I2').querySelector('.card-body').id);
      expect(within(card('I2')).getByRole('textbox', { name: 'Left pole' })).toHaveValue('Never');
    });

    it('selects a question by a click or the focus inside its card', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();

      await user.click(within(card('I2')).getByRole('textbox', { name: 'Left pole' }));
      expect(store.getState().selection.itemKey).toBe(keys.q2);
      expect(screen.getByRole('tab', { name: 'Question I2' })).toHaveAttribute('aria-selected', 'true');
      expect(outlineRow(1).querySelector('.design-editor-outline-item.is-selected')).toHaveTextContent('How serious');

      act(() => within(card('I1')).getByRole('textbox', { name: 'Right pole' }).focus());
      expect(store.getState().selection.itemKey).toBe(keys.q1);

      await user.click(within(card('I2')).getByText(/^Scale values: 1-/));
      expect(store.getState().selection.itemKey).toBe(keys.q2);
    });

    it('keeps the "Phase" tab when the focus moves inside the selected question\'s card', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      act(() => store.selectItem(keys.q1));
      act(() => store.showInspectorTab('phase'));

      await user.click(within(card('I1')).getByRole('textbox', { name: 'Left pole' }));
      expect(store.getState().selection).toMatchObject({ itemKey: keys.q1, tab: 'phase' });
    });

    it('opens a folded card selected from the outline, and scrolls it into view', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      await user.click(toggle('I2'));
      act(() => store.selectPhase(keys.p1));
      const scrollIntoView = vi.fn();
      card('I2').closest('li').scrollIntoView = scrollIntoView;

      await user.click(within(outlineRow(1)).getByRole('button', { name: /How serious/ }));
      expect(store.getState().selection.itemKey).toBe(keys.q2);
      expect(toggle('I2')).toHaveAttribute('aria-expanded', 'true');
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    });

    it('does not scroll a card that selected its own question', async () => {
      const user = userEvent.setup();
      await renderEditor();
      const scrollIntoView = vi.fn();
      card('I2').closest('li').scrollIntoView = scrollIntoView;

      await user.click(toggle('I2'));
      expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('drags an open card within the phase', async () => {
      const { store, keys } = await renderEditor();
      const row = (code) => card(code).closest('li');

      drag(grip(row('I1')), row('I2'), { after: true });
      expect(itemKeys(store, keys.p1)).toEqual([keys.q2, keys.q1]);
      expect(toggle('I1')).toHaveAttribute('aria-expanded', 'true');
      expect(toggle('I2')).toHaveAttribute('aria-expanded', 'true');
    });
  });

  it('adds a phase from the outline and selects it', async () => {
    const user = userEvent.setup();
    const { store } = await renderEditor();

    await user.click(within(outline()).getByRole('button', { name: 'Add a phase' }));
    expect(phaseKeys(store)).toHaveLength(4);
    expect(phaseHeading()).toHaveAccessibleName('Phase 4 of 4');
  });

  it('opens the phase\'s settings in the inspector from a chip', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    act(() => store.selectItem(keys.q1));

    const chips = screen.getByRole('list', { name: 'Phase settings' });
    await user.click(within(chips).getByRole('button', { name: /10 min/ }));
    expect(screen.getByRole('tab', { name: 'Phase' })).toHaveAttribute('aria-selected', 'true');
    expect(store.getState().selection.itemKey).toBe(keys.q1);
  });

  describe('the preserve mark', () => {
    it('marks a team phase moved before every team phase, right after the move', async () => {
      const user = userEvent.setup();
      const { store, keys } = await renderEditor();
      expect(screen.queryByTitle(PRESERVE_MESSAGE)).not.toBeInTheDocument();
      act(() => store.selectPhase(keys.p3));

      await user.click(screen.getByRole('button', { name: 'Move phase 3 up' }));
      expect(within(outlineRow(2)).getByTitle(PRESERVE_MESSAGE)).toBeInTheDocument();
      expect(store.getState().document.phases[1].grouping_algorithm).toBe('preserve');

      await user.click(screen.getByRole('button', { name: 'Move phase 2 down' }));
      expect(screen.queryByTitle(PRESERVE_MESSAGE)).not.toBeInTheDocument();
    });

    it('marks it after the team phase before it is deleted, and after a drag', async () => {
      const user = userEvent.setup();
      const { keys, store } = await renderEditor();

      drag(grip(outlineRow(3)), outlineRow(1));
      expect(within(outlineRow(1)).getByTitle(PRESERVE_MESSAGE)).toBeInTheDocument();
      act(() => {
        store.undo();
      });
      expect(screen.queryByTitle(PRESERVE_MESSAGE)).not.toBeInTheDocument();

      await chooseFromMenu(user, 'Phase 2 actions', 'Delete phase…');
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete phase' }));
      expect(phaseKeys(store)).toEqual([keys.p1, keys.p3]);
      expect(within(outlineRow(2)).getByTitle(PRESERVE_MESSAGE)).toBeInTheDocument();
    });
  });

  describe('the design\'s data', () => {
    it('edits the title and the description', async () => {
      const user = userEvent.setup();
      const { store } = await renderEditor();

      await user.click(within(outline()).getByRole('button', { name: /Design details/ }));
      const title = screen.getByRole('textbox', { name: 'Title of this design' });
      await user.clear(title);
      await user.type(title, 'Loyalty');
      expect(screen.getByRole('heading', { level: 1, name: 'Loyalty' })).toBeInTheDocument();
      expect(screen.getByText('Not saved')).toBeInTheDocument();

      await user.type(screen.getByRole('textbox', { name: 'Description' }), 'Three phases');
      expect(store.getState().document.description).toBe('Three phases');
      await user.clear(screen.getByRole('textbox', { name: 'Description' }));
      expect(Object.hasOwn(store.getState().document, 'description')).toBe(false);
    });

    it('changes the language, the case and the tags of a design not in use', async () => {
      const user = userEvent.setup();
      const cases = { search: vi.fn(async () => [{ id: 9, title: 'Otro caso' }]) };
      const tags = { search: vi.fn(async () => [{ id: 6, label: 'lealtad', categoryLabel: 'Valores' }]) };
      const { store } = await renderEditor({ apis: { cases, tags } });
      act(() => store.selectDesignData());

      await user.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'en_US');
      expect(store.getState().columns.languageCode).toBe('en_US');

      expect(screen.getByText(`${CASE.title} (Ana Soto)`)).toBeInTheDocument();
      await user.type(screen.getByRole('textbox', { name: 'Associated case' }), 'Otro');
      await user.click(await screen.findByRole('option', { name: 'Otro caso' }));
      expect(store.getState().columns.caseId).toBe(9);
      await user.click(screen.getByRole('button', { name: 'Remove' }));
      expect(store.getState().columns.caseId).toBeNull();

      await user.type(screen.getByRole('textbox', { name: 'Semantic tags' }), 'leal');
      await user.click(await screen.findByRole('button', { name: /lealtad/ }));
      expect(store.getState().columns.tags.map((tag) => tag.id)).toEqual([5, 6]);
      expect(tags.search).toHaveBeenCalledWith('leal', { scope: 'design', locale: 'en_US' });
      await user.click(screen.getByRole('button', { name: 'Remove tag: honestidad' }));
      expect(store.getState().columns.tags.map((tag) => tag.id)).toEqual([6]);
    });

    it('locks the case and the language of a design in use, and says why', async () => {
      const { store } = await renderEditor({ entry: designEntry(sampleDesign().document, { inUse: true }) });
      act(() => store.selectDesignData());

      expect(screen.getByRole('combobox', { name: 'Language' })).toBeDisabled();
      expect(screen.getByRole('textbox', { name: 'Associated case' })).toHaveAttribute('readonly');
      expect(screen.getByRole('textbox', { name: 'Associated case' })).toHaveValue(`${CASE.title} (Ana Soto)`);
      expect(screen.getAllByRole('textbox', { name: 'Associated case' })).toHaveLength(1);
      expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
      expect(screen.getByRole('note')).toHaveTextContent('This design has activities, which use its case and language');
      // The rest stays editable.
      expect(screen.getByRole('textbox', { name: 'Title of this design' })).toBeEnabled();
      expect(screen.getByRole('textbox', { name: 'Semantic tags' })).toBeEnabled();
    });

    it('shows the design\'s summary in the inspector', async () => {
      const { store } = await renderEditor();
      act(() => store.selectDesignData());

      expect(screen.getByRole('heading', { name: 'Summary' })).toBeInTheDocument();
      expect(screen.getByText('3 in all · individual: 1 · team: 2')).toBeInTheDocument();
      expect(screen.getByText('polyadic, in phase 2')).toBeInTheDocument();
    });
  });

  it('announces structural changes to screen readers', async () => {
    const user = userEvent.setup();
    await renderEditor();

    await user.click(screen.getByRole('button', { name: 'Move phase 1 down' }));
    await waitFor(() => expect(screen.getByText('Phase 1 moved to position 2.')).toBeInTheDocument());
  });

  it('fills its slots with the components it is given', async () => {
    const SaveState = ({ state }) => <span>{`revision ${state.contentRevision}`}</span>;
    await renderEditor({ slots: { SaveState } });

    expect(screen.getByText('revision 3')).toBeInTheDocument();
  });

  it('speaks Spanish', async () => {
    await renderEditor({ i18n: SPANISH });

    expect(screen.getByRole('navigation', { name: 'Estructura' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Fase 1 de 3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Más acciones de Í1' })).toBeInTheDocument();
  });
});

describe('DesignEditor below 1200 px', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the phase pills, and the outline and the inspector as drawers', async () => {
    const user = userEvent.setup();
    installMatchMedia(1024);
    const { store, keys } = await renderEditor();

    expect(screen.queryByRole('navigation', { name: 'Structure' })).not.toBeInTheDocument();
    const pills = screen.getByRole('list', { name: 'Phases' });
    await user.click(within(pills).getByRole('button', { name: 'Phase 2 · Team · 3' }));
    expect(phaseHeading()).toHaveAccessibleName('Phase 2 of 3');

    await user.click(screen.getByRole('button', { name: 'Structure' }));
    const drawer = screen.getByRole('dialog', { name: 'Structure' });
    await user.click(phaseButton(drawer.querySelectorAll('.design-editor-outline-phase')[2]));
    expect(screen.queryByRole('dialog', { name: 'Structure' })).not.toBeInTheDocument();
    expect(store.getState().selection.phaseKey).toBe(keys.p3);

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument();

    await chooseFromMenu(user, 'More actions for I1', 'Settings');
    expect(within(screen.getByRole('dialog', { name: 'Settings' })).getByRole('tab', { name: 'Question I1' }))
      .toHaveAttribute('aria-selected', 'true');
  });

  it('goes to three areas when the window widens', async () => {
    const media = installMatchMedia(1024);
    await renderEditor();

    act(() => media.resize(1366));
    expect(screen.getByRole('navigation', { name: 'Structure' })).toBeInTheDocument();
  });
});
