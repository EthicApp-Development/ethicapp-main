// The response table and hiding names (#1529), over the dashboard state's
// fake server and socket (src/dashboard/state/__tests__/activityFixtures.js),
// with the teacher catalogs in Spanish.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { LOAD_STATUS } from '../../state/activityStore.js';
import { createServer, response, setupStore } from '../../state/__tests__/activityFixtures.js';
import { HiddenNamesProvider } from '../hiddenNames.jsx';
import ResponsesView from '../table/ResponsesView.jsx';
import { RESULTS_VIEWS } from '../table/useResultsView.js';
import { storageWithResultsView } from './fakeStorage.js';

// These tests read the table: the teacher chose Por participante (#1532).
// The item panels have their own tests (src/dashboard/itemViews/__tests__/).
beforeEach(() => {
  vi.stubGlobal('localStorage', storageWithResultsView(RESULTS_VIEWS.PARTICIPANTS));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });
const ENGLISH = Object.freeze({ locale: 'en_US', t: createCatalogTranslator(TEACHER_CATALOGS, 'en_US', 'en_US') });

// The fixtures' activity with a third participant, Carla, alone in a second
// group of the team phase, and letters that do not follow the names.
function threeParticipants() {
  const server = createServer();
  server.users = [...server.users, { id: 3, name: 'Carla', role: 'A' }];
  server.groups[41] = [
    { id: 7, number: 1, participants: [1, 2], members: [{ id: 1, anon_mask: 'B' }, { id: 2, anon_mask: 'A' }] },
    { id: 9, number: 2, participants: [3], members: [{ id: 3, anon_mask: 'A' }] }
  ];
  server.pseudonyms = [...server.pseudonyms, { userId: 3, number: 12 }];
  return server;
}

async function renderView({ phaseId, server = threeParticipants(), i18n = SPANISH, ...props } = {}) {
  const setup = setupStore({ server });
  setup.store.start();
  const view = render(
    <I18nContext.Provider value={i18n}>
      <HiddenNamesProvider store={setup.store}>
        <ResponsesView store={setup.store} phaseId={phaseId} {...props} />
      </HiddenNamesProvider>
    </I18nContext.Provider>
  );
  await waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
  await screen.findByRole('table');
  return { ...setup, ...view };
}

// The first cell of each body row: the participants' and groups' names.
function rowNames() {
  const [, body] = screen.getAllByRole('rowgroup');
  return within(body).getAllByRole('row').map((row) => within(row).getAllByRole('cell')[0].textContent);
}

function row(name) {
  return screen.getByRole('cell', { name }).closest('tr');
}

function hideNames() {
  fireEvent.click(screen.getByRole('switch', { name: 'Ocultar nombres' }));
}

describe('ResponsesView in an individual phase', () => {
  it('shows the toolbar and one row per participant with their answers', async () => {
    await renderView({ phaseId: 40 });

    expect(screen.getByRole('heading', { level: 3, name: 'Fase 1 · Individual' })).toBeInTheDocument();
    expect(screen.getByText('1 de 3 respondieron todo')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Ocultar nombres' })).not.toBeChecked();
    expect(screen.getByRole('searchbox', { name: 'Buscar participante por nombre' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent))
      .toEqual(['Participante', 'I1Ítem 1Q80 (1-5)*']);
    expect(screen.getByRole('button', { name: 'Ítem 1' })).toHaveAccessibleDescription('Q80');
    expect(rowNames()).toEqual(['Ana', 'Beto', 'Carla']);

    const ana = within(row('Ana'));
    expect(ana.getByText('2')).toBeInTheDocument();
    expect(ana.getByRole('img', { name: 'Esta respuesta incluye un comentario' })).toBeInTheDocument();
    expect(within(row('Beto')).getByText('N/D')).toBeInTheDocument();
  });

  it('shows a response as it arrives', async () => {
    const { socket } = await renderView({ phaseId: 40 });

    act(() => socket.serverEmit('onResponseSubmitted', { ...response(80, 2, 5), phaseId: 40 }));

    await waitFor(() => expect(within(row('Beto')).getByText('5')).toBeInTheDocument());
    expect(screen.getByText('2 de 3 respondieron todo')).toBeInTheDocument();
  });

  it('shows numbers while names are hidden, ordered by number, and the names again once off', async () => {
    const { client } = await renderView({ phaseId: 40 });

    hideNames();

    await waitFor(() => expect(rowNames()).toEqual(['Participante 04', 'Participante 12', 'Participante 37']));
    expect(client.calls).toContain('GET /sessions/10/pseudonyms');
    expect(screen.queryByText('Ana')).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Buscar participante por seudónimo' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: 'Ocultar nombres' }));
    expect(rowNames()).toEqual(['Ana', 'Beto', 'Carla']);
  });

  it('filters the rows by the search, and says when nothing matches', async () => {
    await renderView({ phaseId: 40 });
    const search = screen.getByRole('searchbox', { name: 'Buscar participante por nombre' });

    fireEvent.change(search, { target: { value: 'bé' } });
    await waitFor(() => expect(rowNames()).toEqual(['Beto']));

    fireEvent.change(search, { target: { value: 'zz' } });
    expect(await screen.findByRole('status')).toHaveTextContent('Ningún participante coincide con «zz».');
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar búsqueda' }));
    await waitFor(() => expect(rowNames()).toEqual(['Ana', 'Beto', 'Carla']));
  });

  it('searches the pseudonyms while names are hidden', async () => {
    await renderView({ phaseId: 40 });
    hideNames();
    await waitFor(() => expect(rowNames()).toHaveLength(3));

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '37' } });

    await waitFor(() => expect(rowNames()).toEqual(['Participante 37']));
  });
});

describe('ResponsesView in a team phase', () => {
  it('shows each group\'s members, then its row with the mean and the coefficient of variation', async () => {
    await renderView({ phaseId: 41 });

    expect(screen.getByRole('heading', { level: 3, name: 'Fase 2 · Grupal' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent))
      .toEqual(['Participante', 'Grupo', 'I1Ítem 1Q90 (1-5)*', 'I2', 'Mensajes de Chat']);
    expect(rowNames()).toEqual(['Ana', 'Beto', 'Grupo 1', 'Carla', 'Grupo 2']);

    const group = within(row('Grupo 1'));
    expect(group.getByText('A: 3.00')).toBeInTheDocument();
    expect(group.getByText('CV: 0.33')).toBeInTheDocument();
    expect(group.getByText('Aún no disponible')).toBeInTheDocument();
    expect(row('Grupo 1')).toHaveTextContent('Total: 4');
    expect(within(row('Ana')).getByText('4')).toBeInTheDocument();
  });

  it('shows letters while names are hidden, ordered by letter within each group', async () => {
    await renderView({ phaseId: 41 });

    hideNames();

    await waitFor(() => expect(rowNames()).toEqual(['Integrante A', 'Integrante B', 'Grupo 1', 'Integrante A', 'Grupo 2']));
    expect(screen.queryByText(/Participante \d/)).not.toBeInTheDocument();
    // Beto is "A" in the first group.
    expect(within(screen.getAllByRole('row')[1]).getByText('2')).toBeInTheDocument();
  });

  it('filters by a member and keeps their group\'s row', async () => {
    await renderView({ phaseId: 41 });

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'carla' } });

    await waitFor(() => expect(rowNames()).toEqual(['Carla', 'Grupo 2']));
  });
});

describe('ResponsesView rows', () => {
  it('open a participant or a group, by click or by keyboard', async () => {
    const onOpenRow = vi.fn();
    await renderView({ phaseId: 41, onOpenRow });

    fireEvent.click(row('Beto'));
    fireEvent.keyDown(row('Grupo 1'), { key: 'Enter' });

    expect(onOpenRow.mock.calls).toEqual([[{ kind: 'participant', id: 2 }], [{ kind: 'group', id: 7 }]]);
    expect(row('Ana')).toHaveAttribute('tabindex', '0');
  });

  it('are not interactive without a handler, and take the highlight of the selection', async () => {
    await renderView({ phaseId: 40, highlightedParticipantIds: [3] });

    expect(row('Ana')).not.toHaveAttribute('tabindex');
    expect(row('Carla')).toHaveClass('responses-row-highlighted');
    expect(row('Ana')).not.toHaveClass('responses-row-highlighted');
  });
});

describe('ResponsesView in English', () => {
  it('names the phase and the pseudonyms in English', async () => {
    await renderView({ phaseId: 40, i18n: ENGLISH });

    expect(screen.getByRole('heading', { level: 3, name: 'Phase 1 · Individual' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Hide names' }));

    await waitFor(() => expect(rowNames()).toEqual(['Participant 04', 'Participant 12', 'Participant 37']));
  });
});

describe('ResponsesView before the first phase', () => {
  it('says how to start the activity', async () => {
    const server = threeParticipants();
    server.descriptor = { ...server.descriptor, status: 'initiated', currentPhase: null, phases: [] };
    server.phases = [];
    server.responses = [];
    const setup = setupStore({ server });
    setup.store.start();

    render(
      <I18nContext.Provider value={SPANISH}>
        <HiddenNamesProvider store={setup.store}>
          <ResponsesView store={setup.store} phaseId={null} />
        </HiddenNamesProvider>
      </I18nContext.Provider>
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Para comenzar la actividad');
  });
});
