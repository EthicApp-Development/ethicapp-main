import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSemanticDifferentialDefinition } from '@ethicapp/common/design-templates/sd.template.js';
import { installMatchMedia } from '../../../../dashboard/page/__tests__/fakeMatchMedia.js';
import { renderEditor, SPANISH } from '../../__tests__/editorTestSupport.jsx';
import { findItem } from '../../../model/index.js';

// The semantic differential editor (#1558): what it stores must be what the
// AngularJS sd-item-editor stores for the same edits. The expected
// definitions below follow that component: an `<input type="text">` with
// ng-model (trimmed, no line breaks) for the poles, the minus and plus
// buttons for the points (2 to 10), and normalizeJustificationSettings
// after each justification checkbox and on leaving the minimum length
// field, where a value that is not a whole number of at least five words
// becomes five.

const MOD = /Mac|iP(hone|[oa]d)/u.test(globalThis.navigator?.platform ?? '') ? { metaKey: true } : { ctrlKey: true };

function definitionOf(store, itemKey) {
  return findItem(store.getState().document, itemKey).item.definition;
}

function card(code) {
  return screen.getByRole('article', { name: code });
}

function inspector() {
  return screen.getByRole('tabpanel');
}

async function openQuestion(store, itemKey) {
  act(() => store.selectItem(itemKey));
}

describe('semantic differential editor (#1558)', () => {
  beforeEach(() => {
    installMatchMedia(1920);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('edits a new question as the AngularJS editor stores it', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    act(() => store.selectPhase(keys.p2));

    await user.click(screen.getByRole('button', { name: 'Add question' }));
    await user.click(screen.getByRole('button', { name: 'Semantic differential' }));
    const itemKey = store.getState().selection.itemKey;
    expect(definitionOf(store, itemKey)).toEqual(newSemanticDifferentialDefinition());

    const question = within(card('I2'));
    await user.type(question.getByRole('textbox', { name: 'Left pole' }), '  Strongly disagree ');
    await user.type(question.getByPlaceholderText('Right'), 'Strongly agree');
    expect(question.getByRole('textbox', { name: 'Left pole' })).toHaveValue('  Strongly disagree ');

    const settings = within(inspector());
    await user.click(settings.getByRole('button', { name: 'Add a point to the scale' }));
    await user.click(settings.getByRole('button', { name: 'Add a point to the scale' }));
    expect(question.getByText('Scale values: 1-9')).toBeInTheDocument();

    await user.click(settings.getByRole('switch', { name: 'Justification required' }));
    expect(definitionOf(store, itemKey)).toMatchObject({
      just_required: true, justification_minimum_length_required: false, min_just_length: 0
    });
    // Turned on, the minimum keeps its whole value (0), which is marked.
    await user.click(settings.getByRole('checkbox', { name: 'Minimum word length required for the justification' }));
    expect(definitionOf(store, itemKey)).toMatchObject({
      justification_minimum_length_required: true, min_just_length: 0
    });
    const minimum = settings.getByRole('spinbutton', { name: 'Word minimum' });
    expect(minimum).toHaveValue(0);
    expect(minimum).toHaveAttribute('aria-invalid', 'true');

    await user.clear(minimum);
    await user.type(minimum, '8');
    expect(definitionOf(store, itemKey).min_just_length).toBe(8);
    expect(store.getState().typingProblems).toEqual({});

    expect(definitionOf(store, itemKey)).toEqual({
      q_text: '',
      l_pole: 'Strongly disagree',
      r_pole: 'Strongly agree',
      points: 9,
      just_required: true,
      justification_minimum_length_required: true,
      min_just_length: 8
    });
  });

  it('holds a minimum under five words as a typing problem, and sets five words on leaving the field', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    act(() => {
      store.setField(['phases', keys.p1, 'items', keys.q1, 'definition', 'just_required'], true, { typing: false });
      store.setField(['phases', keys.p1, 'items', keys.q1, 'definition', 'justification_minimum_length_required'], true, { typing: false });
      store.setField(['phases', keys.p1, 'items', keys.q1, 'definition', 'min_just_length'], 10, { typing: false });
    });
    await openQuestion(store, keys.q1);
    const minimum = within(inspector()).getByRole('spinbutton', { name: 'Word minimum' });

    await user.clear(minimum);
    await user.type(minimum, '3');
    expect(definitionOf(store, keys.q1).min_just_length).toBe(10);
    expect(store.getState().typingProblems).toEqual({
      [`${keys.q1}:min_just_length`]: { messageKey: 'edit_error_sd_min_justification_length' }
    });
    expect(within(inspector()).getByText('Minimum justification length must be at least 5 words')).toBeInTheDocument();

    fireEvent.blur(minimum);
    expect(minimum).toHaveValue(5);
    expect(definitionOf(store, keys.q1).min_just_length).toBe(5);
    expect(store.getState().typingProblems).toEqual({});
  });

  it('clears its typing problem when justification is turned off, and drops the minimum', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    await openQuestion(store, keys.q1);
    const settings = within(inspector());
    await user.click(settings.getByRole('switch', { name: 'Justification required' }));
    await user.click(settings.getByRole('checkbox', { name: 'Minimum word length required for the justification' }));
    await user.type(settings.getByRole('spinbutton', { name: 'Word minimum' }), '{Backspace}');
    expect(Object.keys(store.getState().typingProblems)).toEqual([`${keys.q1}:min_just_length`]);

    await user.click(settings.getByRole('switch', { name: 'Justification required' }));
    expect(store.getState().typingProblems).toEqual({});
    expect(definitionOf(store, keys.q1)).toMatchObject({
      just_required: false, justification_minimum_length_required: false, min_just_length: 0
    });
  });

  it('clears its typing problem when another question is opened', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    act(() => {
      store.setField(['phases', keys.p1, 'items', keys.q1, 'definition', 'just_required'], true, { typing: false });
      store.setField(['phases', keys.p1, 'items', keys.q1, 'definition', 'justification_minimum_length_required'], true, { typing: false });
    });
    await openQuestion(store, keys.q1);
    const minimum = within(inspector()).getByRole('spinbutton', { name: 'Word minimum' });
    await user.clear(minimum);
    await user.type(minimum, '2');
    expect(Object.keys(store.getState().typingProblems)).toHaveLength(1);

    await openQuestion(store, keys.q2);
    expect(store.getState().typingProblems).toEqual({});
  });

  it('keeps the points between 2 and 10 with its buttons', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    act(() => store.setField(['phases', keys.p1, 'items', keys.q1, 'definition', 'points'], 3, { typing: false }));
    await openQuestion(store, keys.q1);
    const settings = within(inspector());
    const fewer = settings.getByRole('button', { name: 'Remove a point from the scale' });

    await user.click(fewer);
    expect(definitionOf(store, keys.q1).points).toBe(2);
    expect(fewer).toBeDisabled();

    act(() => store.setField(['phases', keys.p1, 'items', keys.q1, 'definition', 'points'], 10, { typing: false }));
    expect(settings.getByRole('button', { name: 'Add a point to the scale' })).toBeDisabled();
    expect(within(card('I1')).getByText('Scale values: 1-10')).toBeInTheDocument();
  });

  it('stores the question as Markdown once edited, as the AngularJS editor does', async () => {
    const { store, keys } = await renderEditor();
    await openQuestion(store, keys.q1);
    const question = within(card('I1'));
    const textbox = question.getByRole('textbox', { name: 'Question\'s text' });

    fireEvent.keyDown(textbox, { key: 'a', ...MOD });
    fireEvent.click(question.getByRole('button', { name: 'Bold' }));
    expect(definitionOf(store, keys.q1)).toMatchObject({
      q_text: '**Should Ana report her colleague?**',
      q_text_content_type: 'text/markdown'
    });

    fireEvent.click(question.getByRole('button', { name: 'Bold' }));
    expect(definitionOf(store, keys.q1).q_text).toBe('Should Ana report her colleague?');
    expect(Object.keys(definitionOf(store, keys.q1)).sort()).toEqual([
      'just_required', 'justification_minimum_length_required', 'l_pole', 'min_just_length', 'points',
      'q_text', 'q_text_content_type', 'r_pole'
    ]);
  });

  it('shows a value from outside the field, as after an undo', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    await openQuestion(store, keys.q1);
    const left = within(card('I1')).getByRole('textbox', { name: 'Left pole' });

    await user.type(left, 'Never ');
    expect(definitionOf(store, keys.q1).l_pole).toBe('Never');
    expect(left).toHaveValue('Never ');

    act(() => store.undo());
    expect(definitionOf(store, keys.q1).l_pole).toBe('');
    expect(left).toHaveValue('');
  });

  it('marks empty texts, and keeps poles to one line', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    await openQuestion(store, keys.q1);
    const question = within(card('I1'));
    const right = question.getByRole('textbox', { name: 'Right pole' });

    expect(right).toHaveClass('border-warning');
    await user.type(right, 'Always{Enter}!');
    expect(definitionOf(store, keys.q1).r_pole).toBe('Always!');
    expect(right).not.toHaveClass('border-warning');
  });

  it('focuses the text of a question just added', async () => {
    const user = userEvent.setup();
    const { store, keys } = await renderEditor();
    act(() => store.selectPhase(keys.p3));

    await user.click(screen.getByRole('button', { name: 'Add question' }));
    await user.click(screen.getByRole('button', { name: 'Semantic differential' }));
    expect(within(card('I2')).getByRole('textbox', { name: 'Question\'s text' })).toHaveFocus();
  });

  it('shows the question without fields while the editor is read-only', async () => {
    const { store, keys } = await renderEditor();
    await openQuestion(store, keys.q1);
    act(() => store.setReadOnly(true));

    const question = within(card('I1'));
    expect(question.queryByRole('textbox', { name: 'Question\'s text' })).toBeNull();
    expect(question.getByText('Should Ana report her colleague?')).toBeInTheDocument();
    expect(question.getByRole('textbox', { name: 'Left pole' })).toBeDisabled();
    expect(within(inspector()).getByRole('switch', { name: 'Justification required' })).toBeDisabled();
    expect(within(inspector()).getByRole('button', { name: 'Add a point to the scale' })).toBeDisabled();
  });

  it('opens in Spanish', async () => {
    const { store, keys } = await renderEditor({ i18n: SPANISH });
    await openQuestion(store, keys.q1);

    expect(within(card('Í1')).getByRole('textbox', { name: 'Polo izquierdo' })).toHaveAttribute('placeholder', 'Izquierda');
    expect(within(inspector()).getByRole('heading', { name: 'Escala' })).toBeInTheDocument();
    expect(within(inspector()).getByRole('button', { name: 'Agregar un punto a la escala' })).toBeInTheDocument();
  });
});
