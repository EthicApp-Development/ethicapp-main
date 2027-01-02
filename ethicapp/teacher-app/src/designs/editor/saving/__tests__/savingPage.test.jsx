import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { ApiError, API_ERROR_KINDS } from '../../../../api/apiError.js';
import { installMatchMedia } from '../../../../dashboard/page/__tests__/fakeMatchMedia.js';
import DesignEditor from '../../DesignEditor.jsx';
import DesignEditorPage from '../../DesignEditorPage.jsx';
import { createDesignEditorStore } from '../../editorStore.js';
import { useEditorState } from '../../useDesignEditor.js';
import LeaveGuard from '../LeaveGuard.jsx';
import { useDesignSaver } from '../useDesignSaver.js';
import { designEntry, ENGLISH, fakeDesignsApi, sampleDesign, SPANISH } from '../../__tests__/editorTestSupport.jsx';

// Saves follow a short debounce. A failed save is retried only by "Retry
// now": the retry delay outlasts any test (Vitest stops one after 5 s), so
// the retrying state lasts until the test acts, however slow the machine
// (#1655). The retry after each delay is covered with fake timers in
// designSaver.test.js.
const RETRY_DELAY_LONGER_THAN_ANY_TEST_MS = 10 * 60 * 1000;
const SAVING = Object.freeze({ debounceMs: 20, retryDelaysMs: [RETRY_DELAY_LONGER_THAN_ANY_TEST_MS] });

function refusal(status, code, body = {}) {
  return new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status, code, body: { code, ...body } });
}

function deferred() {
  let resolve;
  const promise = new Promise((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

// A designs API that loads the sample design and saves it, answering the
// next revision unless the test queues answers.
function pageApi() {
  const sample = sampleDesign();
  const api = fakeDesignsApi({ entry: designEntry(sample.document) });
  let revision = 3;
  const queued = [];
  api.update = vi.fn(async () => {
    const next = queued.shift();
    if (next instanceof Error) {
      throw next;
    }
    if (next) {
      return next;
    }
    revision += 1;
    return { contentRevision: revision, warnings: [], caseInputs: null };
  });
  api.answerWith = (...answers) => queued.push(...answers);
  return { api, keys: sample.keys };
}

// The editor's route in a data router, as the teacher app's, beside the
// library it goes back to.
async function renderPage({ api, i18n = ENGLISH } = {}) {
  const router = createMemoryRouter(
    [
      { path: '/designs/:id/edit', element: <DesignEditorPage api={api} saving={SAVING} /> },
      { path: '/designs', element: <h1>Designs library</h1> }
    ],
    { initialEntries: ['/designs/41/edit'] }
  );
  const view = render(
    <I18nContext.Provider value={i18n}>
      <RouterProvider router={router} />
    </I18nContext.Provider>
  );
  await screen.findByRole('heading', { level: 1, name: 'Reporting a colleague' });
  return { ...view, router };
}

// The page's parts over a store the test holds, for the changes that the
// phase and item editors of other sub-issues make through the store.
function SavingHarness({ store, api }) {
  const state = useEditorState(store);
  const saver = useDesignSaver(store, { api, ...SAVING });
  return (
    <>
      <DesignEditor store={store} state={state} saver={saver} />
      <LeaveGuard saver={saver} />
    </>
  );
}

async function renderWithStore({ api }) {
  const store = createDesignEditorStore({ designId: 41, api });
  await store.load();
  const router = createMemoryRouter(
    [{ path: '/designs/:id/edit', element: <SavingHarness store={store} api={api} /> }],
    { initialEntries: ['/designs/41/edit'] }
  );
  const view = render(
    <I18nContext.Provider value={ENGLISH}>
      <RouterProvider router={router} />
    </I18nContext.Provider>
  );
  return { ...view, store };
}

async function openDesignData(user) {
  await user.click(within(screen.getByRole('navigation', { name: 'Structure' })).getByRole('button', { name: /Design details/ }));
  return screen.getByRole('textbox', { name: 'Title of this design' });
}

function saveState(container) {
  return container.querySelector('.design-editor-save-state');
}

describe('saving in the design editor', () => {
  beforeEach(() => {
    installMatchMedia(1366);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('saves as the teacher types and says so', async () => {
    const user = userEvent.setup();
    const { api } = pageApi();
    // The answer waits, so "Saving…" can be read however long typing takes.
    const answer = deferred();
    api.answerWith(answer.promise);
    const { container } = await renderPage({ api });
    const title = await openDesignData(user);

    await user.type(title, '!');
    await waitFor(() => expect(saveState(container)).toHaveTextContent('Saving…'));
    await act(async () => answer.resolve({ contentRevision: 4, warnings: [], caseInputs: null }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.update.mock.calls[0][1]).toMatchObject({
      design: { title: 'Reporting a colleague!' },
      caseId: 7,
      languageCode: 'es_CL',
      tagIds: [5],
      expectedContentRevision: 3
    });
  });

  it('says "Guardado" in Spanish', async () => {
    const user = userEvent.setup();
    const { api } = pageApi();
    await renderPage({ api, i18n: SPANISH });
    await user.click(within(screen.getByRole('navigation', { name: 'Estructura' })).getByRole('button', { name: /Datos del diseño/ }));
    await user.type(screen.getByRole('textbox', { name: /título/i }), '!');
    expect(await screen.findByText('Guardado')).toBeInTheDocument();
  });

  it('says that a failed save is being retried, then that it is saved', async () => {
    const user = userEvent.setup();
    const { api } = pageApi();
    // The retried save waits, so "Saving…" can be read after "Retry now".
    const retried = deferred();
    api.answerWith(new ApiError({ kind: API_ERROR_KINDS.NETWORK }), retried.promise);
    const { container } = await renderPage({ api });

    await user.type(await openDesignData(user), '!');
    await waitFor(() => expect(saveState(container)).toHaveTextContent('Could not save. Retrying…'));
    expect(api.update).toHaveBeenCalledTimes(1);
    await user.click(within(saveState(container)).getByRole('button', { name: 'Retry now' }));

    await waitFor(() => expect(saveState(container)).toHaveTextContent('Saving…'));
    expect(within(saveState(container)).queryByRole('button', { name: 'Retry now' })).not.toBeInTheDocument();
    expect(api.update).toHaveBeenCalledTimes(2);
    await act(async () => retried.resolve({ contentRevision: 4, warnings: [], caseInputs: null }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(api.update.mock.calls[1][1]).toMatchObject({
      design: { title: 'Reporting a colleague!' },
      expectedContentRevision: 3
    });
  });

  it('waits while a field holds a value the server would refuse, and names it', async () => {
    const user = userEvent.setup();
    const { api, keys } = pageApi();
    const { container, store } = await renderWithStore({ api });
    const title = await openDesignData(user);
    await user.type(title, '!');
    await screen.findByText('Saved');

    // What the phase settings of sub-issue 09 report for a bad duration.
    act(() => store.reportTypingProblem(`${keys.p1}:duration`, { messageKey: 'save_design_invalid_phase_duration' }));
    await user.type(title, '?');
    await waitFor(() => expect(saveState(container)).toHaveTextContent(
      'Not saved: A phase duration is not valid. Use a whole number of minutes from 1 to 180.'
    ));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(api.update).toHaveBeenCalledTimes(1);

    act(() => store.reportTypingProblem(`${keys.p1}:duration`, null));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(api.update).toHaveBeenCalledTimes(2);
  });

  it('says why a document was refused, where each reason lies', async () => {
    const user = userEvent.setup();
    const { api, keys } = pageApi();
    api.answerWith(refusal(400, 'INVALID_DESIGN_DOCUMENT', {
      errors: [{ code: 'phase-without-items', path: '/phases/0/items', phaseKey: keys.p1 }]
    }));
    const { container } = await renderPage({ api });
    await user.type(await openDesignData(user), '!');

    const alert = await screen.findByTestId('design-save-refused');
    expect(alert).toHaveTextContent('The design could not be saved because its content is not valid. Reload the page and try again.');
    expect(alert).toHaveTextContent('Phase 1:');
    expect(saveState(container)).toHaveTextContent('Not saved');
  });

  describe('a save refused with DESIGN_CHANGED', () => {
    it('stops saving, makes the editor read-only and lists the unsaved changes', async () => {
      const user = userEvent.setup();
      const { api } = pageApi();
      api.answerWith(refusal(409, 'DESIGN_CHANGED', { contentRevision: 8 }));
      const { container } = await renderPage({ api });
      const title = await openDesignData(user);
      await user.type(title, '!');

      const banner = await screen.findByTestId('design-editor-changed');
      expect(banner).toHaveAttribute('role', 'alert');
      expect(banner).toHaveTextContent('The design was not saved: it changed after you opened it.');
      expect(within(banner).getByRole('listitem')).toHaveTextContent('The design\'s details were edited.');
      expect(saveState(container)).toHaveTextContent('Not saved');
      expect(title).toBeDisabled();
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(api.update).toHaveBeenCalledTimes(1);
    });

    it('reloads the stored design', async () => {
      const user = userEvent.setup();
      const { api } = pageApi();
      api.answerWith(refusal(409, 'DESIGN_CHANGED', { contentRevision: 8 }));
      await renderPage({ api });
      await user.type(await openDesignData(user), '!');
      const banner = await screen.findByTestId('design-editor-changed');

      const stored = sampleDesign().document;
      stored.title = 'Saved elsewhere';
      api.getWithTags.mockResolvedValue(designEntry(stored, { contentRevision: 8 }));
      await user.click(within(banner).getByRole('button', { name: 'Reload the saved design' }));

      expect(await screen.findByRole('heading', { level: 1, name: 'Saved elsewhere' })).toBeInTheDocument();
      expect(screen.queryByTestId('design-editor-changed')).not.toBeInTheDocument();
      expect(api.getWithTags).toHaveBeenCalledTimes(2);
    });

    it('copies the changes to the clipboard before reloading', async () => {
      const user = userEvent.setup();
      const writeText = vi.fn(async () => {});
      vi.stubGlobal('navigator', { ...globalThis.navigator, clipboard: { writeText } });
      const { api, keys } = pageApi();
      api.answerWith(refusal(409, 'DESIGN_CHANGED', { contentRevision: 8 }));
      const { store } = await renderWithStore({ api });
      act(() => store.deletePhase(keys.p3));
      const banner = await screen.findByTestId('design-editor-changed');

      await user.click(within(banner).getByRole('button', { name: 'Copy my changes' }));
      expect(writeText).toHaveBeenCalledWith('- Phase 3 deleted.');
      await waitFor(() => expect(screen.queryByTestId('design-editor-changed')).not.toBeInTheDocument());
      expect(api.getWithTags).toHaveBeenCalledTimes(2);
    });

    it('keeps the banner when the clipboard refuses', async () => {
      const user = userEvent.setup();
      vi.stubGlobal('navigator', { ...globalThis.navigator, clipboard: { writeText: vi.fn(async () => { throw new Error('denied'); }) } });
      const { api, keys } = pageApi();
      api.answerWith(refusal(409, 'DESIGN_CHANGED', { contentRevision: 8 }));
      const { store } = await renderWithStore({ api });
      act(() => store.deletePhase(keys.p3));
      const banner = await screen.findByTestId('design-editor-changed');

      await user.click(within(banner).getByRole('button', { name: 'Copy my changes' }));
      expect(await within(banner).findByText(/could not be copied/)).toBeInTheDocument();
      expect(api.getWithTags).toHaveBeenCalledTimes(1);
    });
  });

  describe('"Deshacer"', () => {
    it('undoes a duplicated phase and saves the design as it was', async () => {
      const user = userEvent.setup();
      const { api, keys } = pageApi();
      const { store } = await renderWithStore({ api });

      await user.click(screen.getByRole('button', { name: 'Duplicate phase 1' }));
      const notice = await screen.findByTestId('design-editor-undo-notice');
      expect(notice).toHaveTextContent('Phase 1 duplicated as phase 2.');
      await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
      expect(api.update.mock.calls[0][1].design.phases).toHaveLength(4);

      await user.click(within(notice).getByRole('button', { name: 'Undo' }));
      expect(screen.queryByTestId('design-editor-undo-notice')).not.toBeInTheDocument();
      await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
      expect(api.update.mock.calls[1][1].design.phases.map((phase) => phase.key)).toEqual([keys.p1, keys.p2, keys.p3]);
      expect(store.getState().document.phases).toHaveLength(3);
    });

    it('goes away with the next change, so it never undoes another one', async () => {
      const user = userEvent.setup();
      const { api } = pageApi();
      await renderPage({ api });

      await user.click(screen.getByRole('button', { name: 'Duplicate phase 1' }));
      expect(await screen.findByTestId('design-editor-undo-notice')).toBeInTheDocument();
      await user.type(await openDesignData(user), '!');
      expect(screen.queryByTestId('design-editor-undo-notice')).not.toBeInTheDocument();
    });

    it('is not offered after adding a phase', async () => {
      const user = userEvent.setup();
      const { api } = pageApi();
      await renderPage({ api });
      await user.click(screen.getByRole('button', { name: /Add a phase/ }));
      await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('design-editor-undo-notice')).not.toBeInTheDocument();
    });
  });

  describe('leaving', () => {
    it('saves what waits and goes on when the save succeeds', async () => {
      const user = userEvent.setup();
      const { api } = pageApi();
      const answer = deferred();
      api.answerWith(answer.promise);
      const { router } = await renderPage({ api });
      await user.type(await openDesignData(user), '!');

      await user.click(screen.getByRole('link', { name: /Designs/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
      expect(dialog).toHaveTextContent('Saving your changes…');
      expect(api.update).toHaveBeenCalledTimes(1);

      await act(async () => answer.resolve({ contentRevision: 4 }));
      expect(await screen.findByRole('heading', { name: 'Designs library' })).toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/designs');
    });

    it('asks after a refused save: staying keeps the editor, leaving goes', async () => {
      const user = userEvent.setup();
      const { api } = pageApi();
      // Each blocked navigation tries the save once more before asking.
      const refused = () => refusal(400, 'INVALID_DESIGN_DOCUMENT', { errors: [] });
      api.answerWith(refused(), refused(), refused());
      const { router } = await renderPage({ api });
      await user.type(await openDesignData(user), '!');
      await screen.findByTestId('design-save-refused');

      await user.click(screen.getByRole('link', { name: /Designs/ }));
      let dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
      await waitFor(() => expect(dialog).toHaveTextContent('Some changes to this design have not been saved yet.'));
      await user.click(within(dialog).getByRole('button', { name: 'Stay' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/designs/41/edit');

      await user.click(screen.getByRole('link', { name: /Designs/ }));
      dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
      await waitFor(() => expect(dialog).toHaveTextContent('Some changes to this design have not been saved yet.'));
      await user.click(within(dialog).getByRole('button', { name: 'Leave without saving' }));
      expect(await screen.findByRole('heading', { name: 'Designs library' })).toBeInTheDocument();
      expect(api.update).toHaveBeenCalledTimes(3);
    });

    it('does not ask when everything is saved', async () => {
      const user = userEvent.setup();
      const { api } = pageApi();
      await renderPage({ api });
      await user.type(await openDesignData(user), '!');
      await screen.findByText('Saved');

      await user.click(screen.getByRole('link', { name: /Designs/ }));
      expect(await screen.findByRole('heading', { name: 'Designs library' })).toBeInTheDocument();
    });

    it('asks the browser before the page unloads, only while something is not saved', async () => {
      const user = userEvent.setup();
      const { api } = pageApi();
      // The answer waits, so the save is still in flight when the page asks.
      const answer = deferred();
      api.answerWith(answer.promise);
      await renderPage({ api });

      const unload = () => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      expect(unload()).toBe(false);
      await user.type(await openDesignData(user), '!');
      expect(unload()).toBe(true);
      await act(async () => answer.resolve({ contentRevision: 4, warnings: [], caseInputs: null }));
      await screen.findByText('Saved');
      expect(unload()).toBe(false);
    });
  });
});
