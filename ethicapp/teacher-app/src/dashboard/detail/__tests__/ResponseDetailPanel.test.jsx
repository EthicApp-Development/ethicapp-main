// The response detail side panel and the group chat (#1531), over the
// dashboard state's fake server and socket (src/dashboard/state/__tests__/
// activityFixtures.js), with the teacher catalogs in Spanish. The harness
// wires the table, the panel and its state as the dashboard page does.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { TeacherRealtimeContext } from '../../../realtime/TeacherRealtimeContext.js';
import { storageWithResultsView } from '../../responses/__tests__/fakeStorage.js';
import { HiddenNamesProvider } from '../../responses/hiddenNames.jsx';
import ResponsesView from '../../responses/table/ResponsesView.jsx';
import { RESULTS_VIEWS } from '../../responses/table/useResultsView.js';
import { ACTIVITY_NOTICES, LOAD_STATUS } from '../../state/activityStore.js';
import { createServer, item, response, setupStore } from '../../state/__tests__/activityFixtures.js';
import { useActivityNotice, useSelectedPhase } from '../../state/hooks.js';
import { createGroupChatApi } from '../groupChatApi.js';
import ResponseDetailPanel from '../ResponseDetailPanel.jsx';
import { useResponseDetail } from '../useResponseDetail.js';

const WINDOW_HEIGHT = window.innerHeight;
const SPANISH = Object.freeze({ locale: 'es_CL', t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US') });

// The table and the panel as the page wires them, with buttons that select
// a phase as the navigator does.
function Harness({ store, api }) {
  const { selectedPhaseId, selectPhase } = useSelectedPhase(store);
  const detail = useResponseDetail(store, selectedPhaseId);
  useActivityNotice(store, ACTIVITY_NOTICES.PHASE_TRANSITION, detail.closeOnPhaseTransition);
  return (
    <HiddenNamesProvider store={store}>
      <button type="button" onClick={() => selectPhase(40)}>phase 1</button>
      <button type="button" onClick={() => selectPhase(41)}>phase 2</button>
      <ResponsesView store={store} phaseId={selectedPhaseId} onOpenRow={detail.open} openDetail={detail.selection} />
      {detail.target && (
        <ResponseDetailPanel
          store={store}
          target={detail.target}
          onNavigate={detail.open}
          onClose={detail.close}
          api={api}
        />
      )}
    </HiddenNamesProvider>
  );
}

function chatMessage(id, uid, content, extra = {}) {
  return {
    id,
    uid,
    author_role: 'A',
    author_name: uid === 1 ? 'Ana' : 'Beto',
    content,
    content_type: 'text/plain',
    stime: '2026-12-29T13:44:00.000Z',
    parent_id: null,
    ...extra
  };
}

// The fixtures' activity, with a third participant, Carla, alone in a
// second group of the team phase, and group 1's chat transcript.
function serverWithChat() {
  const server = createServer();
  server.users = [...server.users, { id: 3, name: 'Carla', role: 'A' }];
  server.groups[41] = [
    { id: 7, number: 1, participants: [1, 2], members: [{ id: 1, anon_mask: 'A' }, { id: 2, anon_mask: 'B' }] },
    { id: 9, number: 2, participants: [3], members: [{ id: 3, anon_mask: 'A' }] }
  ];
  server.descriptor.phases[1] = {
    ...server.descriptor.phases[1],
    chatRooms: [{ chatRoomId: 88, groupId: 7, closed: false }, { chatRoomId: 90, groupId: 9, closed: false }]
  };
  server.pseudonyms = [...server.pseudonyms, { userId: 3, number: 12 }];
  server.transcript = [
    chatMessage(501, 1, 'Primero opino yo'),
    { ...chatMessage(502, null, '¿Y si todos actuaran así?'), author_role: 'external_service', author_name: 'Agente de discusión' },
    { ...chatMessage(503, 99, 'Buen punto'), author_role: 'P', author_name: 'Docente 650' }
  ];
  return server;
}

async function renderPanel({ server = serverWithChat(), innerHeight = 1080 } = {}) {
  window.innerHeight = innerHeight;
  const setup = setupStore({ server });
  setup.client.handlers['GET /chat_rooms/88/messages'] = () => ({ chat_messages: structuredClone(server.transcript) });
  setup.client.handlers['GET /chat_rooms/90/messages'] = () => ({ chat_messages: [] });
  setup.client.handlers['POST /chat_rooms/88/messages'] = (body) => ({
    status: 'ok',
    chat_message: { ...chatMessage(600, 99, body.content), author_role: 'P', parent_id: body.parent_id }
  });
  setup.store.start();
  const view = render(
    <I18nContext.Provider value={SPANISH}>
      <TeacherRealtimeContext.Provider value={setup.realtime}>
        <Harness store={setup.store} api={createGroupChatApi(setup.client)} />
      </TeacherRealtimeContext.Provider>
    </I18nContext.Provider>
  );
  await waitFor(() => expect(setup.store.getState().status).toBe(LOAD_STATUS.READY));
  await screen.findByRole('table');
  return { ...setup, ...view };
}

function row(name) {
  return within(screen.getByRole('table')).getByRole('cell', { name, exact: true }).closest('tr');
}

function panel(name) {
  return screen.getByRole('complementary', { name });
}

async function showPhase1() {
  fireEvent.click(screen.getByRole('button', { name: 'phase 1' }));
  await waitFor(() => expect(screen.getByRole('heading', { level: 3, name: 'Fase 1 · Individual' })).toBeInTheDocument());
}

describe('ResponseDetailPanel', () => {
  beforeEach(() => {
    // The table, Por participante: the team phase of the fixtures, with a
    // rankable list, would first open on Por ítem (#1532).
    vi.stubGlobal('localStorage', storageWithResultsView(RESULTS_VIEWS.PARTICIPANTS));
    // The design's case, which the rail and the panel read for its videos.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'ok', result: null }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.innerHeight = WINDOW_HEIGHT;
  });

  describe('for one participant', () => {
    it('opens on a row next to the table, with each item\'s scale and the full justification', async () => {
      await renderPanel();
      await showPhase1();

      fireEvent.click(row('Ana'));

      const detail = panel('Respuesta de Ana');
      expect(screen.getByRole('table')).toBeInTheDocument();
      expect(row('Ana')).toHaveAttribute('aria-current', 'true');
      expect(row('Beto')).not.toHaveAttribute('aria-current');
      expect(detail).toHaveTextContent('Fase 1 · Individual');
      expect(within(detail).getByRole('radio', { name: '2' })).toBeChecked();
      expect(within(detail).getByRole('radio', { name: '3' })).not.toBeChecked();
      expect(detail).toHaveTextContent('Porque');
      expect(within(detail).getByRole('heading', { level: 3 })).toHaveFocus();
    });

    it('moves through the rows with ↑ ↓ and the buttons, and closes on Escape, back on the row', async () => {
      await renderPanel();
      await showPhase1();
      fireEvent.click(row('Ana'));
      const heading = () => within(screen.getByRole('complementary')).getByRole('heading', { level: 3 });

      expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
      fireEvent.keyDown(heading(), { key: 'ArrowDown' });
      expect(panel('Respuesta de Beto')).toBeInTheDocument();
      expect(row('Beto')).toHaveAttribute('aria-current', 'true');
      await waitFor(() => expect(heading()).toHaveFocus());

      fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
      expect(panel('Respuesta de Carla')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
      fireEvent.keyDown(heading(), { key: 'ArrowUp' });
      expect(panel('Respuesta de Beto')).toBeInTheDocument();

      fireEvent.keyDown(heading(), { key: 'Escape' });
      expect(screen.queryByRole('complementary')).toBeNull();
      await waitFor(() => expect(row('Beto')).toHaveFocus());
      expect(row('Beto')).not.toHaveAttribute('aria-current');
    });

    it('replaces its content with another row, and closes on ×', async () => {
      await renderPanel();
      await showPhase1();
      fireEvent.click(row('Ana'));

      fireEvent.click(row('Carla'));
      expect(panel('Respuesta de Carla')).toBeInTheDocument();
      expect(screen.queryByRole('complementary', { name: 'Respuesta de Ana' })).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
      expect(screen.queryByRole('complementary')).toBeNull();
    });

    it('closes when another phase is selected', async () => {
      await renderPanel();
      await showPhase1();
      fireEvent.click(row('Ana'));

      fireEvent.click(screen.getByRole('button', { name: 'phase 2' }));

      await waitFor(() => expect(screen.getByRole('heading', { level: 3, name: 'Fase 2 · Grupal' })).toBeInTheDocument());
      expect(screen.queryByRole('complementary')).toBeNull();
    });

    it('links to the participant\'s group and its chat in a group phase', async () => {
      await renderPanel({ innerHeight: 768 });
      fireEvent.click(row('Ana'));

      fireEvent.click(within(panel('Respuesta de Ana')).getByRole('button', { name: 'Ver Grupo 1 y su chat' }));

      const group = panel('Grupo 1 · Fase 2');
      expect(within(group).getByRole('tab', { name: 'Chat' })).toHaveAttribute('aria-selected', 'true');
      expect(await within(group).findByText('Primero opino yo')).toBeVisible();
    });
  });

  describe('for a group', () => {
    it('shows each item with every member\'s answer, and a note for a type it cannot show yet', async () => {
      await renderPanel();
      fireEvent.click(row('Grupo 1'));

      const group = panel('Grupo 1 · Fase 2');
      expect(row('Ana')).toHaveAttribute('aria-current', 'true');
      expect(row('Beto')).toHaveAttribute('aria-current', 'true');
      expect(row('Grupo 1')).toHaveAttribute('aria-current', 'true');
      expect(row('Carla')).not.toHaveAttribute('aria-current');
      expect(group).toHaveTextContent('Integrantes: 2');
      expect(group).toHaveTextContent('Chat en vivo');

      const [semanticDifferential, rankableList] = within(group).getAllByRole('heading', { level: 5 })
        .map((heading) => heading.closest('section'));
      expect(semanticDifferential).toHaveTextContent('Ítem 1');
      expect(within(semanticDifferential).getByText('Ana')).toBeInTheDocument();
      expect(within(semanticDifferential).getAllByRole('radio', { checked: true }).map((radio) => radio.labels[0].textContent))
        .toEqual(['4', '2']);
      expect(rankableList).toHaveTextContent('Ítem 2');
      expect(rankableList).toHaveTextContent('Este tipo de pregunta aún no está disponible');
    });

    it('follows the table as members answer', async () => {
      const { socket } = await renderPanel();
      fireEvent.click(row('Grupo 1'));
      const semanticDifferential = () => within(panel('Grupo 1 · Fase 2')).getAllByRole('heading', { level: 5 })[0]
        .closest('section');

      act(() => socket.serverEmit('onResponseSubmitted', { ...response(90, 2, 5), phaseId: 41 }));

      await waitFor(() => expect(within(semanticDifferential()).getAllByRole('radio', { checked: true })
        .map((radio) => radio.labels[0].textContent)).toEqual(['4', '5']));
    });

    it('reads the chat, shows a participant\'s message live, and sends the teacher\'s', async () => {
      const { socket, client } = await renderPanel();
      act(() => socket.simulateConnect());
      fireEvent.click(row('Grupo 1'));
      const group = panel('Grupo 1 · Fase 2');

      expect(await within(group).findByText('Primero opino yo')).toBeInTheDocument();
      expect(within(group).getByText(/^Agente de discusión · \d\d:\d\d$/)).toBeInTheDocument();
      expect(within(group).getByText(/^Profesor · \d\d:\d\d$/)).toBeInTheDocument();
      expect(socket.emitted).toContainEqual(['joinGroupChat', 7]);

      // A message of another room of the group is not this chat's.
      act(() => {
        socket.serverEmit('onGroupChatMessage', { ...chatMessage(510, 2, 'Otra sala'), chatRoomId: 77 });
        socket.serverEmit('onGroupChatMessage', { ...chatMessage(511, 2, 'Yo lo bajaría a 3'), chatRoomId: 88 });
      });
      expect(await within(group).findByText('Yo lo bajaría a 3')).toBeInTheDocument();
      expect(within(group).queryByText('Otra sala')).toBeNull();

      // A reply to Beto, which tells the group the teacher is writing.
      fireEvent.click(within(group).getAllByRole('button', { name: 'Responder' }).at(-1));
      expect(within(group).getByText('Respondiendo a')).toBeInTheDocument();
      const composer = within(group).getByRole('textbox', { name: 'Escribe un mensaje al grupo' });
      fireEvent.change(composer, { target: { value: '¿Cambia eso su respuesta?' } });
      expect(socket.emitted).toContainEqual(['chatComposing', { chatRoomId: 88, kind: 'composing' }]);
      fireEvent.click(within(group).getByRole('button', { name: 'Enviar' }));

      await waitFor(() => expect(composer).toHaveValue(''));
      expect(client.calls).toContain('POST /chat_rooms/88/messages');
      expect(within(group).getByText('¿Cambia eso su respuesta?')).toBeInTheDocument();
      expect(socket.emitted).toContainEqual(['chatComposing', { chatRoomId: 88, kind: 'stopped' }]);
      expect(within(group).queryByText('Respondiendo a')).toBeNull();
    });

    it('leaves the group\'s chat when it closes or another group opens', async () => {
      const { socket } = await renderPanel();
      act(() => socket.simulateConnect());
      fireEvent.click(row('Grupo 1'));
      await within(panel('Grupo 1 · Fase 2')).findByText('Primero opino yo');

      fireEvent.click(row('Grupo 2'));
      await waitFor(() => expect(socket.emitted).toContainEqual(['leaveGroupChat', 7]));
      expect(socket.emitted).toContainEqual(['joinGroupChat', 9]);

      fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
      await waitFor(() => expect(socket.emitted).toContainEqual(['leaveGroupChat', 9]));
    });

    it('is read-only in a phase that is no longer the current one', async () => {
      const server = serverWithChat();
      server.descriptor.status = 'finished';
      server.descriptor.currentPhase = null;
      await renderPanel({ server });
      fireEvent.click(row('Grupo 1'));
      const group = panel('Grupo 1 · Fase 2');

      expect(await within(group).findByText('Primero opino yo')).toBeInTheDocument();
      expect(group).toHaveTextContent('Chat de solo lectura');
      expect(group).toHaveTextContent('Este chat está en modo lectura.');
      expect(within(group).queryByRole('textbox')).toBeNull();
      expect(within(group).queryByRole('button', { name: 'Responder' })).toBeNull();
    });

    it('names the members by letter while names are hidden; the teacher and the agent keep their labels', async () => {
      await renderPanel();
      fireEvent.click(row('Grupo 1'));
      const group = panel('Grupo 1 · Fase 2');
      await within(group).findByText('Primero opino yo');

      fireEvent.click(screen.getByRole('switch', { name: 'Ocultar nombres' }));

      await waitFor(() => expect(within(group).getByText(/^Integrante A · \d\d:\d\d$/)).toBeInTheDocument());
      expect(within(group).getByText(/^Agente de discusión · \d\d:\d\d$/)).toBeInTheDocument();
      expect(within(group).getByText(/^Profesor · \d\d:\d\d$/)).toBeInTheDocument();
      expect(within(group).getAllByText('Integrante A').length).toBeGreaterThan(0);
      expect(group).not.toHaveTextContent('Ana');
      expect(group).not.toHaveTextContent('Beto');
    });

    it('names a participant\'s group in their heading while names are hidden', async () => {
      await renderPanel();
      fireEvent.click(screen.getByRole('switch', { name: 'Ocultar nombres' }));
      await waitFor(() => expect(screen.getAllByRole('cell', { name: 'Integrante A' })).toHaveLength(2));

      fireEvent.click(screen.getAllByRole('cell', { name: 'Integrante B' })[0].closest('tr'));

      expect(panel('Respuesta de Integrante B · Grupo 1')).toBeInTheDocument();
    });

    it('splits the answers and the chat in a tall window, with a splitter', async () => {
      await renderPanel({ innerHeight: 1080 });
      fireEvent.click(row('Grupo 1'));
      const group = panel('Grupo 1 · Fase 2');

      expect(within(group).queryByRole('tablist')).toBeNull();
      expect(within(group).getByRole('separator', { name: 'Ajustar la altura de las respuestas y del chat' }))
        .toBeInTheDocument();
      expect(within(group).getByRole('heading', { level: 4, name: 'Respuestas' })).toBeInTheDocument();
      expect(await within(group).findByRole('heading', { level: 4, name: 'Mensajes de Chat (3)' })).toBeInTheDocument();
    });

    it('uses tabs in a 768 px tall window: opens on Respuestas, counts new messages and digests the values', async () => {
      const { socket } = await renderPanel({ innerHeight: 768 });
      act(() => socket.simulateConnect());
      fireEvent.click(row('Grupo 1'));
      const group = panel('Grupo 1 · Fase 2');
      const chatTab = () => within(group).getByRole('tab', { name: /^Chat/ });

      expect(within(group).getByRole('tab', { name: 'Respuestas' })).toHaveAttribute('aria-selected', 'true');
      expect(within(group).queryByRole('separator')).toBeNull();
      await waitFor(() => expect(within(group).getByText('Primero opino yo')).not.toBeVisible());
      // The transcript it opened with counts as read.
      expect(chatTab()).toHaveAccessibleName('Chat');

      act(() => {
        socket.serverEmit('onGroupChatMessage', { ...chatMessage(511, 2, 'Uno'), chatRoomId: 88 });
        socket.serverEmit('onGroupChatMessage', { ...chatMessage(512, 1, 'Dos'), chatRoomId: 88 });
      });
      await waitFor(() => expect(chatTab()).toHaveAccessibleName('Chat Mensajes nuevos: 2'));
      expect(chatTab()).toHaveTextContent(/^Chat2Mensajes nuevos: 2$/);

      fireEvent.click(chatTab());
      expect(chatTab()).toHaveAttribute('aria-selected', 'true');
      expect(chatTab()).toHaveAccessibleName('Chat');
      expect(within(group).getByText('Dos')).toBeVisible();
      expect(within(group).getByText('I1 4 · 2')).toBeInTheDocument();
      // A type the dashboard cannot show has no values to digest.
      expect(within(group).queryByText(/^I2 /)).toBeNull();
    });
  });

  describe('Por ítem', () => {
    it('keeps the panel open on the item panels, still moving through the phase\'s rows', async () => {
      await renderPanel();
      fireEvent.click(row('Ana'));

      fireEvent.click(screen.getByRole('button', { name: 'Por ítem' }));

      expect(screen.queryByRole('table')).toBeNull();
      const heading = () => within(screen.getByRole('complementary')).getByRole('heading', { level: 3 });
      expect(heading()).toHaveTextContent('Respuesta de Ana');
      fireEvent.keyDown(heading(), { key: 'ArrowDown' });
      expect(panel('Respuesta de Beto')).toBeInTheDocument();

      // Back on the table, the panel's row is marked again.
      fireEvent.click(screen.getByRole('button', { name: 'Por participante' }));
      expect(row('Beto')).toHaveAttribute('aria-current', 'true');
      fireEvent.keyDown(heading(), { key: 'Escape' });
      expect(screen.queryByRole('complementary')).toBeNull();
    });
  });

  describe('the phase', () => {
    it('closes the panel when the next phase starts', async () => {
      const { server, socket } = await renderPanel();
      act(() => socket.simulateConnect());
      fireEvent.click(row('Grupo 1'));
      expect(panel('Grupo 1 · Fase 2')).toBeInTheDocument();

      server.startPhase3();
      server.descriptor.phases[2] = { ...server.descriptor.phases[2], items: [item(95, 0)] };
      act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 42, phaseNumber: 3, reason: 'teacher' }));

      await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    });

    it('closes the panel of a restarted phase, whose chat rooms close', async () => {
      const { socket } = await renderPanel();
      act(() => socket.simulateConnect());
      fireEvent.click(row('Grupo 1'));

      act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 41, phaseNumber: 2, reason: 'restart' }));

      await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull());
    });

    it('keeps the panel of another phase when a phase restarts', async () => {
      const { socket, notices } = await renderPanel();
      act(() => socket.simulateConnect());
      await showPhase1();
      fireEvent.click(row('Ana'));

      act(() => socket.serverEmit('onPhaseTransition', { sessionId: 10, phaseId: 41, phaseNumber: 2, reason: 'restart' }));

      await waitFor(() => expect(notices).toContainEqual(expect.objectContaining({ phaseId: 41, reason: 'restart' })));
      expect(panel('Respuesta de Ana')).toBeInTheDocument();
    });
  });

  describe('a chat room the descriptor does not list', () => {
    it('is the room the server names for the group', async () => {
      const server = serverWithChat();
      server.descriptor.phases[1] = { ...server.descriptor.phases[1], chatRooms: [] };
      const { client } = await renderPanel({ server });
      client.handlers['GET /groups/7/responses?phase_id=41'] = () => ({ responses: [], chatRoomId: 88 });

      fireEvent.click(row('Grupo 1'));

      expect(await within(panel('Grupo 1 · Fase 2')).findByText('Primero opino yo')).toBeInTheDocument();
      expect(client.calls).toContain('GET /chat_rooms/88/messages');
    });
  });
});
