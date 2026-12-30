import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newDesignDocument, newPhase } from '@ethicapp/common/design-templates/design-v2.template.js';
import { installMatchMedia } from '../../../../dashboard/page/__tests__/fakeMatchMedia.js';
import { designEntry, ENGLISH, renderEditor, sampleDesign, sdItem, SPANISH } from '../../__tests__/editorTestSupport.jsx';
import {
  catalogService,
  fakeExternalServicesApi,
  instanceConfiguration,
  quietPhaseServices
} from '../../phase/__tests__/phaseTestSupport.js';

// The problems of frame F (#1559): the counter in the editor bar, the list
// grouped by phase with "Ir", the marks, and the messages next to each
// field, in the three areas (1920 px) and in two areas with the inspector
// as a drawer (1024 px).

const t = ENGLISH.t;

// The sample design with `edit(document, keys)` applied, and the server's
// completeness errors `errorsOf(keys)`.
async function renderWithErrors({ edit = () => {}, errorsOf = () => [], phaseServices, strict = false } = {}) {
  const sample = sampleDesign();
  edit(sample.document, sample.keys);
  const errors = errorsOf(sample.keys);
  const view = await renderEditor({
    entry: designEntry(sample.document, { complete: errors.length === 0, completenessErrors: errors }),
    strict,
    ...(phaseServices ? { phaseServices } : {})
  });
  return { ...view, keys: sample.keys };
}

function problemsButton(name = /problems?$/) {
  return screen.getByRole('button', { name });
}

function problemsList() {
  return screen.getByRole('region', { name: /problems?$/ });
}

async function openList(user) {
  await user.click(problemsButton());
  return problemsList();
}

// "Ir" on the list's entry that says `message`.
async function goTo(user, message) {
  const list = await openList(user);
  const entry = within(list).getByText(message, { exact: false }).closest('li');
  await user.click(within(entry).getByRole('button', { name: t('design_editor_problems_go') }));
  await waitFor(() => expect(screen.queryByRole('region', { name: /problems?$/ })).not.toBeInTheDocument());
}

// The messages shown next to fields, leaving out the marks' hidden texts.
function inPlaceMessages(message) {
  return screen.queryAllByText(message).filter((element) => !element.closest('.design-editor-problem-mark'));
}

function focusedWithin(selector) {
  return document.activeElement?.closest(selector) ?? null;
}

const MIN_LENGTH = (keys) => ({
  code: 'minimum-length-too-short',
  path: '/phases/0/items/0/definition/min_just_length',
  phaseKey: keys.p1,
  itemKey: keys.q1,
  minimum: 5
});

function withMinimumLength(document) {
  Object.assign(document.phases[0].items[0].definition, {
    just_required: true,
    justification_minimum_length_required: true,
    min_just_length: 0
  });
}

const POLYADIC_FIELDS = [
  { key: 'max_interventions', label: 'Max interventions', type: 'integer', default: 3, validation: { minimum: 1, maximum: 5 } }
];

function servicesFixture() {
  return quietPhaseServices({
    externalServices: fakeExternalServicesApi({
      services: [catalogService('polyadic', { label: 'Discussion agent' })],
      configurations: { polyadic: instanceConfiguration(POLYADIC_FIELDS) }
    })
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the problems counter and list at 1920 px', () => {
  it('says the design has no problems', async () => {
    installMatchMedia(1920);
    await renderWithErrors();

    expect(screen.getByText('No problems')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /problems?$/ })).not.toBeInTheDocument();
  });

  it('counts the problems and lists them by phase, closing with Escape', async () => {
    installMatchMedia(1920);
    const user = userEvent.setup();
    await renderWithErrors({
      edit: (document) => {
        document.title = ' ';
        document.phases[1].items[0].definition.l_pole = '';
      },
      errorsOf: (keys) => [
        { code: 'empty-text', path: '/title' },
        { code: 'empty-text', path: '/phases/1/items/0/definition/l_pole', phaseKey: keys.p2, itemKey: keys.q3 },
        { code: 'phase-without-items', path: '/phases/2/items', phaseKey: keys.p3 }
      ]
    });

    const list = await openList(user);
    expect(within(list).getByRole('heading', { level: 2, name: '3 problems' })).toBeInTheDocument();
    expect(within(list).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
      .toEqual(['Design details', 'Phase 2', 'Phase 3']);
    const entries = within(list).getAllByRole('listitem').map((entry) => entry.querySelector('span').textContent);
    expect(entries).toEqual([
      t('design_error_empty_title'),
      `I1: ${t('edit_error_sd_missing_value_left_pole')}`,
      t('error_no_items_defined')
    ]);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: '3 problems' })).not.toBeInTheDocument();
    expect(problemsButton('3 problems')).toHaveFocus();
  });

  it('follows the completeness each save answers', async () => {
    installMatchMedia(1920);
    const { store, keys } = await renderWithErrors();
    expect(screen.getByText('No problems')).toBeInTheDocument();

    act(() => {
      store.setField(['phases', keys.p1, 'instructions'], '', { typing: true });
      store.markSaved(store.savePoint(), {
        contentRevision: 4,
        complete: false,
        completenessErrors: [{ code: 'empty-text', path: '/phases/0/instructions', phaseKey: keys.p1 }]
      });
    });
    expect(problemsButton('1 problem')).toBeInTheDocument();
    expect(inPlaceMessages(t('error_phase_instructions_required'))).toHaveLength(1);

    act(() => {
      store.setField(['phases', keys.p1, 'instructions'], 'Read the case.', { typing: true });
      store.markSaved(store.savePoint(), { contentRevision: 5, complete: true, completenessErrors: [] });
    });
    expect(screen.getByText('No problems')).toBeInTheDocument();
  });

  it('keeps the errors of the last save while newer changes wait, and says so', async () => {
    installMatchMedia(1920);
    const user = userEvent.setup();
    const { store, keys } = await renderWithErrors({
      edit: (document) => {
        document.phases[0].instructions = '';
      },
      errorsOf: (keys) => [{ code: 'empty-text', path: '/phases/0/instructions', phaseKey: keys.p1 }]
    });

    act(() => store.setField(['phases', keys.p1, 'instructions'], 'Written, not saved yet.', { typing: true }));

    const list = await openList(user);
    expect(within(list).getByText(t('error_phase_instructions_required'))).toBeInTheDocument();
    expect(within(list).getByText(t('design_editor_problems_after_save'))).toBeInTheDocument();
  });

  it('marks the phases and questions with problems', async () => {
    installMatchMedia(1920);
    const { store, keys } = await renderWithErrors({
      edit: (document) => {
        document.phases[1].items[0].definition.l_pole = '';
      },
      errorsOf: (keys) => [
        { code: 'empty-text', path: '/phases/1/items/0/definition/l_pole', phaseKey: keys.p2, itemKey: keys.q3 }
      ]
    });
    const message = t('edit_error_sd_missing_value_left_pole');
    const outline = screen.getByRole('navigation', { name: 'Structure' });
    const rows = outline.querySelectorAll('.design-editor-outline-phase');

    expect(within(rows[1]).getByTitle(message)).toBeInTheDocument();
    expect(within(rows[0]).queryByTitle(message)).not.toBeInTheDocument();

    act(() => store.selectPhase(keys.p2));
    const outlineItem = outline.querySelector('.design-editor-outline-item');
    expect(within(outlineItem).getByTitle(message)).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'I1' })).getByTitle(message)).toBeInTheDocument();
  });

  it('words the list in Spanish', async () => {
    installMatchMedia(1920);
    const user = userEvent.setup();
    const sample = sampleDesign();
    sample.document.title = '';
    await renderEditor({
      entry: designEntry(sample.document, { complete: false, completenessErrors: [{ code: 'empty-text', path: '/title' }] }),
      i18n: SPANISH
    });

    await user.click(screen.getByRole('button', { name: '1 problema' }));
    const list = screen.getByRole('region', { name: '1 problema' });
    expect(within(list).getByRole('heading', { level: 3, name: 'Datos del diseño' })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Ir' })).toBeInTheDocument();
  });
});

describe.each([
  ['three areas', 1920],
  ['two areas', 1024]
])('"Ir" in %s', (layout, width) => {
  const narrow = width < 1200;

  function settingsDrawer() {
    return screen.queryByRole('dialog', { name: 'Settings' });
  }

  it('focuses the design\'s title, with its message under it', async () => {
    installMatchMedia(width);
    const user = userEvent.setup();
    await renderWithErrors({
      edit: (document) => {
        document.title = '';
      },
      errorsOf: () => [{ code: 'empty-text', path: '/title' }]
    });

    await goTo(user, t('design_error_empty_title'));

    const title = screen.getByRole('textbox', { name: t('design_title_input_label') });
    await waitFor(() => expect(title).toHaveFocus());
    expect(title).toHaveClass('is-invalid');
    expect(title).toHaveAccessibleDescription(t('design_error_empty_title'));
  });

  it('focuses a phase setting in the inspector (the grouping method)', async () => {
    installMatchMedia(width);
    const user = userEvent.setup();
    const { store, keys } = await renderWithErrors({
      edit: (document) => {
        document.phases[1].grouping_algorithm = null;
      },
      errorsOf: (keys) => [
        { code: 'grouping-algorithm-missing', path: '/phases/1/grouping_algorithm', phaseKey: keys.p2 }
      ]
    });

    await goTo(user, t('error_must_select_grouping_algorithm'));

    expect(store.getState().selection).toEqual({ phaseKey: keys.p2, itemKey: null, tab: 'phase' });
    if (narrow) {
      expect(settingsDrawer()).toBeInTheDocument();
    }
    const method = screen.getByRole('combobox', { name: t('grouping_mode_label_text') });
    await waitFor(() => expect(method).toHaveFocus());
    // The field's own check says it; the server's error is not shown twice.
    expect(inPlaceMessages(t('error_must_select_grouping_algorithm'))).toHaveLength(1);
  });

  it('focuses the first invalid field of an AI service\'s settings', async () => {
    installMatchMedia(width);
    const user = userEvent.setup();
    const { store, keys } = await renderWithErrors({ phaseServices: servicesFixture() });
    act(() => store.selectPhase(keys.p2));
    if (narrow) {
      await user.click(screen.getByRole('button', { name: 'Settings' }));
    }
    const field = await screen.findByRole('spinbutton', { name: 'Max interventions' });
    await user.type(field, '9');
    act(() => field.blur());
    expect(field).not.toHaveFocus();
    expect(problemsButton('1 problem')).toBeInTheDocument();

    await goTo(user, t('save_design_invalid_service_settings'));

    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Max interventions' })).toHaveFocus());
  });

  it('focuses the rich text of the phase\'s instructions', async () => {
    installMatchMedia(width);
    const user = userEvent.setup();
    const { store, keys } = await renderWithErrors({
      edit: (document) => {
        document.phases[0].instructions = '';
      },
      errorsOf: (keys) => [{ code: 'empty-text', path: '/phases/0/instructions', phaseKey: keys.p1 }]
    });
    act(() => store.selectPhase(keys.p3));

    await goTo(user, t('error_phase_instructions_required'));

    expect(store.getState().selection.phaseKey).toBe(keys.p1);
    await waitFor(() => expect(focusedWithin('.design-editor-instructions .rich-text-editor')).not.toBeNull());
    expect(settingsDrawer()).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: t('phase_instructions_title') }))
      .getByText(t('error_phase_instructions_required'))).toBeInTheDocument();
  });

  it('focuses the rich text in StrictMode too, whose view is made again in the same commit', async () => {
    installMatchMedia(width);
    const user = userEvent.setup();
    const { store, keys } = await renderWithErrors({
      strict: true,
      edit: (document) => {
        document.phases[0].instructions = '';
      },
      errorsOf: (keys) => [{ code: 'empty-text', path: '/phases/0/instructions', phaseKey: keys.p1 }]
    });
    act(() => store.selectPhase(keys.p3));

    await goTo(user, t('error_phase_instructions_required'));

    await waitFor(() => expect(focusedWithin('.design-editor-instructions .rich-text-editor')).not.toBeNull());
  });

  it('opens the question and focuses a field of its card (the left pole)', async () => {
    installMatchMedia(width);
    const user = userEvent.setup();
    const { store, keys } = await renderWithErrors({
      edit: (document) => {
        document.phases[1].items[0].definition.l_pole = '';
      },
      errorsOf: (keys) => [
        { code: 'empty-text', path: '/phases/1/items/0/definition/l_pole', phaseKey: keys.p2, itemKey: keys.q3 }
      ]
    });

    await goTo(user, t('edit_error_sd_missing_value_left_pole'));

    expect(store.getState().selection).toEqual({ phaseKey: keys.p2, itemKey: keys.q3, tab: 'item' });
    const pole = screen.getByRole('textbox', { name: t('corrections_left_pole') });
    await waitFor(() => expect(pole).toHaveFocus());
    expect(pole).toHaveAccessibleDescription(t('edit_error_sd_missing_value_left_pole'));
    expect(settingsDrawer()).not.toBeInTheDocument();
  });

  it('opens the question and focuses a field of its inspector (the minimum length)', async () => {
    installMatchMedia(width);
    const user = userEvent.setup();
    const { store, keys } = await renderWithErrors({
      edit: withMinimumLength,
      errorsOf: (keys) => [MIN_LENGTH(keys)]
    });
    act(() => store.selectPhase(keys.p2));

    await goTo(user, t('edit_error_sd_min_justification_length'));

    expect(store.getState().selection).toEqual({ phaseKey: keys.p1, itemKey: keys.q1, tab: 'item' });
    if (narrow) {
      expect(settingsDrawer()).toBeInTheDocument();
    }
    const field = screen.getByRole('spinbutton', { name: t('min_words_label') });
    await waitFor(() => expect(field).toHaveFocus());
    expect(inPlaceMessages(t('edit_error_sd_min_justification_length'))).toHaveLength(1);
  });

  it('focuses the notice of a question this editor cannot edit, which lists its errors', async () => {
    installMatchMedia(width);
    const user = userEvent.setup();
    const ranking = {
      key: 'rankable0001',
      type: 'rankable-list',
      definitionSchema: 'rankable-list/v1',
      definition: { q_text: 'Order them', elements: [{ key: 'el1', name: 'Ana' }] }
    };
    const phase = { ...newPhase({ items: [sdItem('Should Ana report?'), ranking] }), instructions: 'Read.' };
    const document = newDesignDocument('Mixed', [phase]);
    await renderEditor({
      entry: designEntry(document, {
        complete: false,
        completenessErrors: [{
          code: 'too-few-elements', path: '/phases/0/items/1/definition/elements', phaseKey: phase.key, itemKey: ranking.key, minimum: 2
        }]
      })
    });
    const message = t('design_error_too_few_elements', { minimum: 2 });

    await goTo(user, message);

    const card = within(screen.getByRole('article', { name: 'I2' }));
    await waitFor(() => expect(card.getByRole('note')).toHaveFocus());
    expect(card.getByText(message, { selector: '.design-editor-field-problems div' })).toBeInTheDocument();
  });

  it('focuses "Add phase" for a design without phases', async () => {
    installMatchMedia(width);
    const user = userEvent.setup();
    await renderEditor({
      entry: designEntry(newDesignDocument('Empty', []), {
        complete: false,
        completenessErrors: [{ code: 'no-phases', path: '/phases' }]
      })
    });

    await goTo(user, t('error_no_phases_defined'));

    const [addPhase] = screen.getAllByRole('button', { name: t('add_phase_button_text') });
    await waitFor(() => expect(addPhase).toHaveFocus());
  });
});
