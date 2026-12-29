// The Diseño tab's changes (#1534): its actions by capability, a change from
// its dialog to the tab and the response table, the live update when
// another dashboard corrects an item or restarts the phase, and the history.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { RESULTS_VIEW_STORAGE_KEY, RESULTS_VIEWS } from '../../responses/table/useResultsView.js';
import { HiddenNamesProvider } from '../../responses/hiddenNames.jsx';
import ResponsesView from '../../responses/table/ResponsesView.jsx';
import { createFakeStorage } from '../../responses/__tests__/fakeStorage.js';
import ActivityDesignTab from '../../tabs/ActivityDesignTab.jsx';
import DesignTab from '../../tabs/DesignTab.jsx';
import { ENGLISH, SPANISH, correctionsServer, refuse, setupCorrections } from './correctionsTestSupport.jsx';

// The design's case, which the tab reads: none.
function stubCaseFetch() {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'ok', result: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  })));
}

beforeEach(() => {
  stubCaseFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderTab({ server = correctionsServer(), i18n = SPANISH, withTable = false } = {}) {
  const setup = await setupCorrections({ server });
  const onToast = vi.fn();
  render(
    <I18nContext.Provider value={i18n}>
      <HiddenNamesProvider store={setup.store}>
        <ActivityDesignTab store={setup.store} onToast={onToast} api={setup.api} />
        {withTable && <ResponsesView store={setup.store} phaseId={41} />}
      </HiddenNamesProvider>
    </I18nContext.Provider>
  );
  await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(3));
  return { ...setup, onToast };
}

const phaseCard = (number) => screen.getAllByRole('article')[number - 1];
const button = (name) => screen.getByRole('button', { name });

function correctOnServer(server, itemInstanceId, text) {
  server.descriptor = {
    ...server.descriptor,
    phases: server.descriptor.phases.map((phase) => ({
      ...phase,
      items: phase.items.map((entry) => (entry.itemInstanceId === itemInstanceId
        ? { ...entry, revision: 2, definition: { ...entry.definition, q_text: text } }
        : entry))
    }))
  };
}

describe('the Diseño tab\'s actions', () => {
  it('show each action only where the phase or the item takes it', async () => {
    await renderTab();
    const [finished, current, pending] = [1, 2, 3].map(phaseCard);

    expect(screen.getByText(/Este es el diseño que usa la actividad/)).toBeInTheDocument();
    // A finished phase takes only its items' texts.
    expect(within(finished).queryByRole('button', { name: /Editar las preguntas/ })).toBeNull();
    expect(within(finished).queryByRole('button', { name: /Editar las instrucciones/ })).toBeNull();
    expect(within(finished).getByRole('button', { name: 'Editar la pregunta 1 de la fase 1' })).toBeInTheDocument();
    expect(finished).toHaveTextContent('Esta fase está finalizada: solo se pueden editar los textos de sus preguntas.');
    // The phase in progress and a later one take everything.
    for (const [card, number] of [[current, 2], [pending, 3]]) {
      expect(within(card).getByRole('button', { name: `Editar las preguntas de la fase ${number}` })).toBeInTheDocument();
      expect(within(card).getByRole('button', { name: `Editar las instrucciones de la fase ${number}` })).toBeInTheDocument();
      expect(within(card).getByRole('button', { name: `Editar la pregunta 1 de la fase ${number}` })).toBeInTheDocument();
    }
  });

  it('are left out of a DesignTab given none, as the design editor\'s preview uses it', async () => {
    const setup = await setupCorrections();
    const { descriptor } = setup.store.getState();
    render(
      <I18nContext.Provider value={SPANISH}>
        <DesignTab design={descriptor.design} descriptor={descriptor} />
      </I18nContext.Provider>
    );

    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(/Esta fase está finalizada/)).toBeNull();
  });

  it('show none once the activity is finished, and say so', async () => {
    const server = correctionsServer();
    server.descriptor = { ...server.descriptor, status: 'finished' };
    await renderTab({ server });

    expect(screen.getByRole('status')).toHaveTextContent('La actividad está finalizada o archivada: su diseño ya no se puede editar.');
    expect(screen.queryByRole('button', { name: /^Editar/ })).toBeNull();
  });

  it('correct an item of the phase in progress: a new revision the tab and the table mark', async () => {
    vi.stubGlobal('localStorage', createFakeStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.PARTICIPANTS }));
    const server = correctionsServer();
    const { answer, onToast, sent } = await renderTab({ server, withTable: true });
    answer('PATCH /activities/10/items/90', () => {
      correctOnServer(server, 90, 'Q90 corregida');
      return { status: 'corrected', restarted: false, phaseId: 41, phaseNumber: 2 };
    });
    const opener = button('Editar la pregunta 1 de la fase 2');

    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Texto de pregunta'), { target: { value: 'Q90 corregida' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.map((request) => request.call)).toEqual(['PATCH /activities/10/items/90']);
    expect(onToast).toHaveBeenCalledWith({ type: 'success', messageKey: 'corrections_saved', params: { number: 2 }, timeout: 6000 });
    // Read again at once, without waiting for the socket event.
    const corrected = await within(phaseCard(2)).findByText(/Editada/);
    expect(corrected).toHaveAttribute('title', 'Pregunta editada (revisión 2)');
    expect(phaseCard(2)).toHaveTextContent('Q90 corregida');
    expect(screen.getByRole('columnheader', { name: /Ítem 1/ })).toHaveTextContent('Pregunta editada (revisión 2)');
    expect(opener).toHaveFocus();
  });

  it('change a later phase\'s questions and instructions, which the phase will start with', async () => {
    const server = correctionsServer();
    const { answer, socket, store } = await renderTab({ server });
    answer('PATCH /activities/10/phases/p3/instructions', ({ instructions }) => {
      server.descriptor.design.phases[2].instructions = instructions;
      return { status: 'corrected', phaseId: null, phaseNumber: 3 };
    });
    answer('PUT /activities/10/phases/p3/items', ({ items }) => {
      server.descriptor.design.phases[2].items = items;
      return { status: 'corrected', phaseId: null, phaseNumber: 3 };
    });

    fireEvent.click(button('Editar las instrucciones de la fase 3'));
    fireEvent.change(screen.getByLabelText('Instrucciones'), { target: { value: 'Concluyan juntos.' } });
    fireEvent.click(button('Guardar cambios'));
    await waitFor(() => expect(phaseCard(3)).toHaveTextContent('Concluyan juntos.'));

    fireEvent.click(button('Editar las preguntas de la fase 3'));
    fireEvent.click(button('Agregar pregunta'));
    fireEvent.change(screen.getByLabelText('Texto de pregunta'), { target: { value: 'Q nueva' } });
    fireEvent.click(button('Guardar cambios'));
    await waitFor(() => expect(within(phaseCard(3)).getAllByRole('listitem')).toHaveLength(2));
    expect(phaseCard(3)).toHaveTextContent('Q nueva');

    // The phase starts with the snapshot's items.
    server.startPhase3();
    server.descriptor.phases[2] = {
      ...server.descriptor.phases[2],
      items: server.descriptor.design.phases[2].items.map((entry, position) => ({
        itemInstanceId: 300 + position,
        itemKey: entry.key,
        itemType: entry.type,
        position,
        definitionSchema: entry.definitionSchema,
        definition: entry.definition,
        revision: 1
      }))
    };
    act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 42, phaseNumber: 3, reason: 'teacher' }));
    await waitFor(() => expect(phaseCard(3)).toHaveTextContent('en curso'));
    expect(store.getState().descriptor.currentPhase.id).toBe(42);
    expect(phaseCard(3)).toHaveTextContent('Q nueva');
  });

  it('say a refusal in the dialog and keep the tab as it was', async () => {
    const { answer, onToast } = await renderTab();
    answer('PATCH /activities/10/phases/p2/instructions', refuse(409, 'ACTIVITY_ARCHIVED'));

    fireEvent.click(button('Editar las instrucciones de la fase 2'));
    fireEvent.change(screen.getByLabelText('Instrucciones'), { target: { value: 'Otra' } });
    fireEvent.click(button('Guardar cambios'));

    expect(await screen.findByRole('alert')).toHaveTextContent('La actividad está archivada: ya no se puede editar.');
    expect(onToast).not.toHaveBeenCalled();
    expect(phaseCard(2)).toHaveTextContent('Discutan.');
  });
});

describe('the live update', () => {
  it('marks an item another dashboard corrected (onItemsCorrected) in the tab and the table', async () => {
    vi.stubGlobal('localStorage', createFakeStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.PARTICIPANTS }));
    const server = correctionsServer();
    const { socket } = await renderTab({ server, withTable: true });
    expect(within(phaseCard(2)).queryByText(/Editada/)).toBeNull();

    correctOnServer(server, 90, 'Q90 de otro panel');
    act(() => socket.serverEmit('onItemsCorrected', {
      sessionId: 10, phaseId: 41, phaseNumber: 2, items: [{ itemInstanceId: 90, revision: 2 }]
    }));

    expect(await within(phaseCard(2)).findByText(/Editada/)).toBeInTheDocument();
    expect(phaseCard(2)).toHaveTextContent('Q90 de otro panel');
    expect(screen.getByRole('columnheader', { name: /Ítem 1/ })).toHaveTextContent('Pregunta editada (revisión 2)');
  });

  it('reopens a phase another dashboard restarted with empty responses in the table and the item panels', async () => {
    vi.stubGlobal('localStorage', createFakeStorage({ [RESULTS_VIEW_STORAGE_KEY]: RESULTS_VIEWS.PARTICIPANTS }));
    const server = correctionsServer();
    const { socket } = await renderTab({ server, withTable: true });
    const anaRow = () => screen.getByRole('cell', { name: 'Ana' }).closest('tr');
    await waitFor(() => expect(within(anaRow()).getByText('4')).toBeInTheDocument());

    server.descriptor = {
      ...server.descriptor,
      phases: server.descriptor.phases.map((phase) => (phase.id === 41
        ? { ...phase, items: phase.items.map((entry) => ({ ...entry, itemInstanceId: entry.itemInstanceId + 100 })) }
        : phase))
    };
    server.responses = server.responses.map((entry) => (entry.phaseId === 41 ? { ...entry, responses: [] } : entry));
    act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 41, phaseNumber: 2, reason: 'restart' }));

    await waitFor(() => expect(within(anaRow()).queryByText('4')).toBeNull());
    expect(within(anaRow()).getAllByText('N/D').length).toBeGreaterThan(0);
    expect(screen.getByText('0 de 2 respondieron todo')).toBeInTheDocument();

    fireEvent.click(button('Por ítem'));
    const panelHeading = screen.getAllByRole('heading', { level: 4 }).find((heading) => heading.textContent.startsWith('I1'));
    expect(within(panelHeading.closest('section')).getByTitle('0 de 2 respondieron')).toBeInTheDocument();
  });
});

describe('the history of changes', () => {
  const HISTORY = {
    items: [{
      itemInstanceId: 90, itemKey: 'k90', phaseNumber: 2, revision: 2,
      reason: 'ambigua', correctedAt: '2026-12-29T10:03:00.000Z', superseded: false
    }],
    restarts: [{
      id: 3, phaseNumber: 2, reason: null, structuralCorrection: true,
      supersededInstances: 2, closedRooms: 1, cancelledJobs: 0, restartedAt: '2026-12-29T10:04:00.000Z'
    }]
  };

  it('is collapsed and not read until it is first expanded, then lists every change, newest first', async () => {
    const { client, answer } = await renderTab();
    answer('GET /activities/10/corrections', HISTORY);
    const toggle = button('Cambios durante la actividad');

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(client.calls).not.toContain('GET /activities/10/corrections');

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const history = screen.getByRole('region', { name: 'Cambios durante la actividad' });
    await waitFor(() => expect(within(history).getAllByRole('listitem')).toHaveLength(2));
    const [restart, revision] = within(history).getAllByRole('listitem');
    expect(restart).toHaveTextContent('Fase 2 reiniciada para cambiar sus preguntas');
    expect(restart).toHaveTextContent('preguntas reemplazadas: 2 · salas de chat cerradas: 1 · tareas de IA canceladas: 0');
    expect(revision).toHaveTextContent('Fase 2: se editó la pregunta 1 (revisión 2)');
    expect(revision).toHaveTextContent('“ambigua”');
    expect(within(revision).getByRole('time')).toHaveAttribute('dateTime', '2026-12-29T10:03:00.000Z');
  });

  it('is refreshed on demand and after each change the dashboard follows', async () => {
    const { client, answer, socket } = await renderTab();
    answer('GET /activities/10/corrections', { items: [], restarts: [] });
    fireEvent.click(button('Cambios durante la actividad'));
    expect(await screen.findByText('No se han hecho cambios en esta actividad.')).toBeInTheDocument();

    answer('GET /activities/10/corrections', HISTORY);
    fireEvent.click(button('Actualizar'));
    await waitFor(() => expect(screen.getAllByText(/Fase 2/, { selector: 'li span' }).length).toBeGreaterThan(0));

    const reads = () => client.calls.filter((call) => call === 'GET /activities/10/corrections').length;
    const before = reads();
    act(() => socket.serverEmit('onItemsCorrected', { sessionId: 10, phaseId: 41, phaseNumber: 2, items: [] }));
    await waitFor(() => expect(reads()).toBe(before + 1));
    act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 41, phaseNumber: 2, reason: 'restart' }));
    await waitFor(() => expect(reads()).toBe(before + 2));
  });

  it('says when it cannot be read', async () => {
    const { answer } = await renderTab();
    answer('GET /activities/10/corrections', refuse(500, null));

    fireEvent.click(button('Cambios durante la actividad'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudieron cargar los cambios de la actividad. Inténtalo nuevamente.'
    );
  });

  it('speaks English', async () => {
    const { answer } = await renderTab({ i18n: ENGLISH });
    answer('GET /activities/10/corrections', HISTORY);

    fireEvent.click(button(ENGLISH.t('corrections_history_title')));

    expect(await screen.findByText(ENGLISH.t('corrections_history_restart_structural', { phase: 2 }))).toBeInTheDocument();
  });
});
