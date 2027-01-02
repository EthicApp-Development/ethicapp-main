import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '../../../../dashboard/page/__tests__/fakeMatchMedia.js';
import { designEntry, renderEditor, sampleDesign } from '../../__tests__/editorTestSupport.jsx';
import { catalogService, fakeExternalServicesApi, quietPhaseServices } from './phaseTestSupport.js';

// prosemirror-keymap reads "Mod" as Cmd where navigator.platform is Apple's.
const MOD = /Mac|iP(hone|[oa]d)/u.test(globalThis.navigator?.platform ?? '') ? { metaKey: true } : { ctrlKey: true };

function phaseOf(store, key) {
  return store.getState().document.phases.find((phase) => phase.key === key);
}

function instructionsField() {
  return screen.getByRole('textbox', { name: 'Instructions' });
}

function chips() {
  return within(screen.getByRole('list', { name: 'Phase settings' })).getAllByRole('button').map((chip) => chip.textContent);
}

describe('the phase area\'s instructions and chips', () => {
  beforeEach(() => {
    installMatchMedia(1920);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stores the instructions and their content type', async () => {
    const { store, keys } = await renderEditor();
    expect(phaseOf(store, keys.p1).instructionsContentType).toBeUndefined();

    fireEvent.keyDown(instructionsField(), { key: 'a', ...MOD });
    // The instructions' toolbar comes before the open question cards' (#1639).
    const [toolbar] = screen.getAllByRole('toolbar', { name: 'Text formatting' });
    fireEvent.click(within(toolbar).getByRole('button', { name: /^Bold/ }));
    expect(phaseOf(store, keys.p1)).toMatchObject({ instructions: '**Read the case.**', instructionsContentType: 'text/markdown' });

    fireEvent.keyDown(instructionsField(), { key: 'i', ...MOD });
    expect(phaseOf(store, keys.p1).instructions).toBe('*__Read the case.__*');
    // The first change set both fields; the next ones are typing in one field.
    expect(store.getState().history.unsaved.map((entry) => entry.change.path.at(-1))).toEqual(['instructions', 'instructions']);
  });

  it('marks empty instructions, which a complete design needs', async () => {
    const sample = sampleDesign();
    sample.document.phases[0].instructions = '';
    await renderEditor({ entry: designEntry(sample.document) });

    expect(instructionsField()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/Participants read these instructions when the phase starts/)).toBeInTheDocument();
  });

  it('starts a phase checked, and unchecking hides the field and keeps the text (#1491)', async () => {
    const { store, keys } = await renderEditor();
    const checkbox = screen.getByRole('checkbox', { name: 'This phase has instructions' });
    expect(checkbox).toBeChecked();
    expect(Object.hasOwn(phaseOf(store, keys.p1), 'hasInstructions')).toBe(false);

    fireEvent.click(checkbox);
    expect(phaseOf(store, keys.p1)).toMatchObject({ hasInstructions: false, instructions: 'Read the case.' });
    expect(screen.queryByRole('textbox', { name: 'Instructions' })).not.toBeInTheDocument();
    expect(screen.getByText(/This phase has no instructions: participants go straight to its questions/)).toBeInTheDocument();
    expect(store.getState().history.unsaved.at(-1).change.path.at(-1)).toBe('hasInstructions');

    fireEvent.click(screen.getByRole('checkbox', { name: 'This phase has instructions' }));
    expect(Object.hasOwn(phaseOf(store, keys.p1), 'hasInstructions')).toBe(false);
    expect(instructionsField()).toHaveTextContent('Read the case.');
  });

  it('undoes unchecking the box like any other field (#1491)', async () => {
    const { store, keys } = await renderEditor();
    fireEvent.click(screen.getByRole('checkbox', { name: 'This phase has instructions' }));
    expect(phaseOf(store, keys.p1).hasInstructions).toBe(false);

    act(() => {
      store.undo();
    });
    expect(Object.hasOwn(phaseOf(store, keys.p1), 'hasInstructions')).toBe(false);
    expect(screen.getByRole('checkbox', { name: 'This phase has instructions' })).toBeChecked();
    expect(instructionsField()).toHaveTextContent('Read the case.');
  });

  it('does not mark empty instructions in a phase without them (#1491)', async () => {
    const sample = sampleDesign();
    Object.assign(sample.document.phases[0], { instructions: '', hasInstructions: false });
    await renderEditor({ entry: designEntry(sample.document) });

    expect(screen.getByRole('checkbox', { name: 'This phase has instructions' })).not.toBeChecked();
    expect(screen.queryByRole('textbox', { name: 'Instructions' })).not.toBeInTheDocument();
  });

  it('says a phase has no instructions in a read-only editor, whatever text it keeps (#1491)', async () => {
    const sample = sampleDesign();
    sample.document.phases[0].hasInstructions = false;
    const { store } = await renderEditor({ entry: designEntry(sample.document) });
    act(() => store.setReadOnly(true));

    expect(screen.queryByRole('checkbox', { name: 'This phase has instructions' })).not.toBeInTheDocument();
    expect(screen.getByText('This phase has no instructions.')).toBeInTheDocument();
    expect(screen.queryByText('Read the case.')).not.toBeInTheDocument();
  });

  it('shows the instructions read-only in a read-only editor', async () => {
    const { store } = await renderEditor();
    act(() => store.setReadOnly(true));

    expect(screen.queryByRole('textbox', { name: 'Instructions' })).not.toBeInTheDocument();
    expect(screen.getByText('Read the case.')).toBeInTheDocument();
  });

  it('summarizes the settings, naming the AI services as the catalog does', async () => {
    const phaseServices = quietPhaseServices({
      externalServices: fakeExternalServicesApi({
        services: [catalogService('polyadic', { label: 'Discussion agent' })],
        registeredIds: ['polyadic']
      })
    });
    const { store, keys } = await renderEditor({ phaseServices });
    act(() => store.selectPhase(keys.p2));

    await waitFor(() => expect(chips()).toContain('Discussion agent'));
    expect(chips()).toEqual([
      'Team · groups of 3 · random',
      'Chat · anonymous',
      'no time limit',
      'Responses of phase 1',
      'Discussion agent'
    ]);

    act(() => store.selectPhase(keys.p3));
    expect(chips()[0]).toBe('Team · previous groups');
  });

  it('names a service the catalog does not list by its id', async () => {
    const { store, keys } = await renderEditor();
    act(() => store.selectPhase(keys.p2));
    await waitFor(() => expect(chips()).toContain('polyadic'));
  });
});
