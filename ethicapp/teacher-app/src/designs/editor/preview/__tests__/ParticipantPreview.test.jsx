import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { newDesignDocument, newPhase } from '@ethicapp/common/design-templates/design-v2.template.js';
import { newSemanticDifferentialItem } from '@ethicapp/common/design-templates/sd.template.js';
import { installMatchMedia } from '../../../../dashboard/page/__tests__/fakeMatchMedia.js';
import { CASE, designEntry, renderEditor, sampleDesign, SPANISH } from '../../__tests__/editorTestSupport.jsx';

// The participant preview (#1560, frames J and K of docs/design/design-editor/).

function previewButton() {
  return screen.getByRole('button', { name: 'Preview' });
}

function previewPanel(phaseNumber = 1) {
  return screen.getByRole('region', { name: `Preview · Phase ${phaseNumber}` });
}

function participantScreen() {
  return screen.getByRole('region', { name: 'Participant\'s screen' });
}

/** One individual phase of ten minutes with a semantic differential that asks for 3 words. */
function semanticDifferentialDesign() {
  const question = newSemanticDifferentialItem({
    q_text: 'Should Sebastián have told the teacher?',
    l_pole: 'He should have',
    r_pole: 'He should not have',
    just_required: true,
    justification_minimum_length_required: true,
    min_just_length: 3
  });
  const phase = { ...newPhase({ items: [question] }), instructions: 'Answer **on your own**.', instructionsContentType: 'text/markdown', durationMinutes: 10 };
  return { document: newDesignDocument('The leaked test', [phase]), question, phase };
}

function caseResponse() {
  return new Response(JSON.stringify({
    status: 'ok',
    result: {
      id: CASE.id,
      title: CASE.title,
      pdfPath: '/uploads/cases/7/case.pdf',
      documentProcessing: { status: 'completed' },
      representations: [{ rel: 'rendered-image', href: '/uploads/cases/7/pages/1.png', mediaType: 'image/png', pageNumber: 1 }],
      videos: [],
      documents: []
    }
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('the participant preview at 1920 px', () => {
  beforeEach(() => {
    installMatchMedia(1920);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('opens over the inspector and closes back to it, outside the document and the undo history', async () => {
    const user = userEvent.setup();
    const { store } = await renderEditor();
    const before = store.getState();

    expect(previewButton()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('complementary', { name: 'Settings' })).toBeInTheDocument();

    await user.click(previewButton());
    expect(previewButton()).toHaveAttribute('aria-pressed', 'true');
    expect(previewPanel()).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Settings' })).toBeNull();
    // The outline and the phase stay in view.
    expect(screen.getByRole('navigation', { name: 'Structure' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Phase 1 of 3' })).toBeInTheDocument();

    expect(previewPanel()).toHaveFocus();

    await user.click(within(previewPanel()).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('region', { name: /^Preview/ })).toBeNull();
    expect(screen.getByRole('complementary', { name: 'Settings' })).toBeInTheDocument();
    expect(previewButton()).toHaveFocus();

    await user.click(previewButton());
    await user.click(previewButton());
    expect(screen.queryByRole('region', { name: /^Preview/ })).toBeNull();

    const after = store.getState();
    expect(after.document).toBe(before.document);
    expect(after.history).toBe(before.history);
  });

  it('"Teléfono" keeps the inspector\'s width; "Escritorio" widens the panel over the phase', async () => {
    const user = userEvent.setup();
    const { container } = await renderEditor();

    await user.click(previewButton());
    const aside = container.querySelector('.design-editor-area-preview');
    expect(aside).toHaveClass('is-phone');
    expect(within(previewPanel()).getByRole('button', { name: 'Phone' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(previewPanel()).getByRole('button', { name: 'Desktop' }));
    expect(aside).toHaveClass('is-desktop');
    expect(previewPanel()).toHaveClass('design-preview-desktop');

    // The width stays when the preview opens again.
    await user.click(previewButton());
    await user.click(previewButton());
    expect(container.querySelector('.design-editor-area-preview')).toHaveClass('is-desktop');
  });

  it('closes when the teacher asks for the inspector, from a settings chip', async () => {
    const user = userEvent.setup();
    await renderEditor();

    await user.click(previewButton());
    const chips = screen.getByRole('list', { name: 'Phase settings' });
    await user.click(within(chips).getAllByRole('button')[0]);

    expect(screen.queryByRole('region', { name: /^Preview/ })).toBeNull();
    expect(screen.getByRole('complementary', { name: 'Settings' })).toBeInTheDocument();
  });

  it('shows a semantic differential phase as the student app does, with nothing to send', async () => {
    const user = userEvent.setup();
    const { document } = semanticDifferentialDesign();
    const { store } = await renderEditor({ entry: designEntry(document) });
    const { history } = store.getState();

    await user.click(previewButton());
    const screenArea = participantScreen();

    expect(within(screenArea).getByText('The leaked test')).toBeInTheDocument();
    expect(within(screenArea).getByText('Time left')).toBeInTheDocument();
    expect(within(screenArea).getByText('10:00')).toBeInTheDocument();
    expect(within(screenArea).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Case', 'Phase 1']);
    expect(within(screenArea).getByRole('tab', { name: 'Phase 1' })).toHaveAttribute('aria-selected', 'true');
    expect(screenArea.querySelector('.phase-instructions')).toHaveTextContent('Instructions');
    expect(within(screenArea).getByText('on your own').tagName).toBe('STRONG');
    expect(within(screenArea).getByText('Should Sebastián have told the teacher?')).toBeInTheDocument();
    expect(within(screenArea).getByText('He should have')).toBeInTheDocument();
    expect(within(screenArea).getByText('He should not have')).toBeInTheDocument();
    expect(within(screenArea).getAllByRole('radio')).toHaveLength(7);
    expect(within(previewPanel()).getByText('As a participant')).toBeInTheDocument();
    expect(within(previewPanel()).getByText(/no responses are sent/)).toBeInTheDocument();

    // The rules can be tried: the scale, the word count against the minimum.
    await user.click(within(screenArea).getByLabelText('5'));
    expect(within(screenArea).getByLabelText('5')).toBeChecked();
    await user.type(within(screenArea).getByPlaceholderText('Write your justification here'), 'Because it was unfair');
    expect(within(screenArea).getByText('Current words: 4')).toBeInTheDocument();
    expect(within(screenArea).getByText('Minimum words: 3')).toBeInTheDocument();
    expect(within(screenArea).getByRole('button', { name: 'Submit response' })).toBeDisabled();
    // Nothing the participant typed reaches the design.
    expect(store.getState().history).toBe(history);
  });

  it('shows no instructions for a phase without them, and follows the checkbox (#1491)', async () => {
    const user = userEvent.setup();
    const { document } = semanticDifferentialDesign();
    document.phases[0].hasInstructions = false;
    await renderEditor({ entry: designEntry(document) });

    await user.click(previewButton());
    expect(participantScreen().querySelector('.phase-instructions')).toBeNull();
    expect(within(participantScreen()).getByText('Should Sebastián have told the teacher?')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'This phase has instructions' }));
    await waitFor(() => expect(participantScreen().querySelector('.phase-instructions')).not.toBeNull());
    expect(within(participantScreen()).getByText('on your own').tagName).toBe('STRONG');
  });

  it('shows an item of a type without a participant view as unavailable, as the student app does', async () => {
    const user = userEvent.setup();
    const ranking = {
      key: '00000000-0000-4000-8000-000000000999',
      type: 'rankable-list',
      definitionSchema: 'rankable-list/v1',
      definition: { q_text: 'Rank them', elements: [] }
    };
    const question = newSemanticDifferentialItem({ q_text: 'And now?' });
    const document = newDesignDocument('Mixed', [newPhase({ items: [ranking, question] })]);
    await renderEditor({ entry: designEntry(document) });

    await user.click(previewButton());
    const screenArea = participantScreen();

    expect(within(screenArea).getByText('This item cannot be shown in this version of the app.')).toBeInTheDocument();
    expect(within(screenArea).getByText('And now?')).toBeInTheDocument();
  });

  it('follows the editor: the draft as it changes, the selected phase and the selected question', async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
    onTestFinished(() => {
      if (original) {
        Object.defineProperty(Element.prototype, 'scrollIntoView', original);
      } else {
        delete Element.prototype.scrollIntoView;
      }
    });
    const { store, keys } = await renderEditor();

    await user.click(previewButton());
    expect(within(participantScreen()).getByText('Should Ana report her colleague?')).toBeInTheDocument();

    act(() => {
      store.setField(['phases', keys.p1, 'items', keys.q1, 'definition', 'q_text'], 'Should Ana tell her boss?', { typing: true });
    });
    expect(within(participantScreen()).getByText('Should Ana tell her boss?')).toBeInTheDocument();

    act(() => {
      store.selectItem(keys.q2);
    });
    const marked = participantScreen().querySelector('[aria-current="true"]');
    expect(marked).toHaveAttribute('data-item-key', keys.q2);
    expect(marked).toHaveTextContent('How serious is the mistake?');
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(marked);

    act(() => {
      store.selectPhase(keys.p2);
    });
    const panel = previewPanel(2);
    const screenArea = participantScreen();
    expect(within(screenArea).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Case', 'Phase 1', 'Phase 2']);
    expect(within(screenArea).getByText('Did your view change?')).toBeInTheDocument();
    expect(within(panel).getByText('As member A of a group of 3')).toBeInTheDocument();
    // Phase 1's responses, as samples.
    expect(within(screenArea).getByText('Responses from previous phases')).toBeInTheDocument();

    // The chat: sample messages with the members' masks, and where the
    // phase's AI agent would intervene.
    await user.click(within(screenArea).getByRole('button', { name: 'Open Chat' }));
    const chat = within(screenArea).getByRole('region', { name: 'Group chat (sample)' });
    expect(within(chat).getByText('B')).toBeInTheDocument();
    expect(within(chat).getByText('You')).toBeInTheDocument();
    expect(within(chat).getByText('AI agent (sample)')).toBeInTheDocument();
    expect(within(chat).getByText(/would step in here/)).toBeInTheDocument();
    expect(within(chat).getByRole('textbox')).toBeDisabled();

    // An earlier phase, as participants see it once it is over.
    await user.click(within(screenArea).getByRole('tab', { name: 'Phase 1' }));
    expect(within(screenArea).getByText(/This phase is not active/)).toBeInTheDocument();
    expect(within(screenArea).getAllByRole('radio').every((radio) => radio.disabled)).toBe(true);

    // "Datos del diseño" has no phase to show.
    act(() => {
      store.selectDesignData();
    });
    expect(screen.getByRole('region', { name: 'Preview' })).toHaveTextContent('Choose a phase in the outline');
  });

  it('sends no request but the case\'s, when its tab opens', async () => {
    const user = userEvent.setup();
    const fetch = vi.fn(async (url) => (String(url).endsWith(`/cases/${CASE.id}`) ? caseResponse() : new Response('{}', { status: 404 })));
    vi.stubGlobal('fetch', fetch);
    const { keys, store } = await renderEditor();
    const before = fetch.mock.calls.length;

    await user.click(previewButton());
    const screenArea = participantScreen();
    await user.click(within(screenArea).getAllByRole('radio')[2]);
    act(() => {
      store.selectPhase(keys.p2);
    });
    await user.click(within(participantScreen()).getByRole('button', { name: 'Open Chat' }));
    await user.click(within(previewPanel(2)).getByRole('button', { name: 'Desktop' }));
    expect(fetch.mock.calls.length).toBe(before);

    await user.click(within(participantScreen()).getByRole('tab', { name: 'Case' }));
    await waitFor(() => expect(within(participantScreen()).getByAltText('Case document page 1')).toBeInTheDocument());

    const urls = fetch.mock.calls.slice(before).map(([url]) => new URL(String(url), 'http://localhost').pathname);
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((path) => path.endsWith(`/cases/${CASE.id}`))).toBe(true);
  });

  it('speaks Spanish in Spanish', async () => {
    const user = userEvent.setup();
    await renderEditor({ i18n: SPANISH });

    await user.click(screen.getByRole('button', { name: 'Vista previa' }));
    const panel = screen.getByRole('region', { name: 'Vista previa · Fase 1' });
    expect(within(panel).getByRole('button', { name: 'Teléfono' })).toBeInTheDocument();
    expect(within(panel).getByText(/no se envían respuestas/)).toBeInTheDocument();
    expect(within(panel).getByRole('tab', { name: 'Caso' })).toBeInTheDocument();
    expect(within(panel).getAllByRole('button', { name: 'Enviar respuesta' }).every((button) => button.disabled)).toBe(true);
  });
});

describe('the participant preview below 1200 px', () => {
  beforeEach(() => {
    installMatchMedia(1024);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens in the inspector\'s drawer, which "Escritorio" widens and ✕ closes', async () => {
    const user = userEvent.setup();
    await renderEditor({ entry: designEntry(sampleDesign().document) });

    await user.click(previewButton());
    const drawer = screen.getByRole('dialog', { name: 'Preview · Phase 1' });
    expect(within(drawer).getByRole('region', { name: 'Participant\'s screen' })).toBeInTheDocument();

    await user.click(within(drawer).getByRole('button', { name: 'Desktop' }));
    expect(drawer.querySelector('.design-preview')).toHaveClass('design-preview-desktop');

    await user.click(within(drawer).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: /^Preview/ })).toBeNull();
    expect(previewButton()).toHaveAttribute('aria-pressed', 'false');
  });

  it('gives way to the outline drawer and comes back when it closes', async () => {
    const user = userEvent.setup();
    await renderEditor();

    await user.click(previewButton());
    await user.click(screen.getByRole('button', { name: 'Structure' }));
    expect(screen.queryByRole('dialog', { name: /^Preview/ })).toBeNull();

    await user.click(within(screen.getByRole('dialog', { name: 'Structure' })).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('dialog', { name: 'Preview · Phase 1' })).toBeInTheDocument();
  });
});
