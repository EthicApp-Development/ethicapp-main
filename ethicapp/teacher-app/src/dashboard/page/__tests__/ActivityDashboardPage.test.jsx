import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSocket } from '../../../realtime/__tests__/fakeSocket.js';
import { TeacherRealtimeContext } from '../../../realtime/TeacherRealtimeContext.js';
import { createTeacherRealtime } from '../../../realtime/teacherRealtime.js';
import { createFakeApiClient, createServer, refusal, response } from '../../state/__tests__/activityFixtures.js';
import { storageWithResultsView } from '../../responses/__tests__/fakeStorage.js';
import { RESULTS_VIEWS } from '../../responses/table/useResultsView.js';
import ActivityDashboardPage from '../ActivityDashboardPage.jsx';
import { installMatchMedia } from './fakeMatchMedia.js';

// The page's fetch, answered by the fake API client over the fake server.
function stubFetch(client) {
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    try {
      const body = method === 'GET'
        ? await client.get(url)
        : await client.post(url, init.body ? JSON.parse(init.body) : undefined);
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    } catch (error) {
      return new Response(JSON.stringify(error.body ?? {}), {
        status: error.status ?? 500,
        headers: { 'content-type': 'application/json' }
      });
    }
  }));
}

function renderPage({ path = '/activities/10', change = () => {} } = {}) {
  const server = createServer();
  server.descriptor = { ...server.descriptor, name: 'Ética en la práctica', description: 'Sección 3', code: 'k00211' };
  change(server);
  const client = createFakeApiClient(server);
  // The rail's reads besides the store (05/12).
  client.handlers['GET /activities/10/launch-notice'] = () => ({ servicesNotRunning: [] });
  client.handlers['GET /designs/7/case'] = () => ({ status: 'ok', result: null });
  stubFetch(client);
  const socket = createFakeSocket();
  const realtime = createTeacherRealtime({
    connect: () => socket,
    checkSession: async () => ({}),
    logger: { warn: vi.fn(), error: vi.fn() }
  });
  const view = render(
    <TeacherRealtimeContext.Provider value={realtime}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="activities/:id" element={<ActivityDashboardPage />} />
        </Routes>
      </MemoryRouter>
    </TeacherRealtimeContext.Provider>
  );
  return { ...view, server, client, socket };
}

const bar = () => screen.getByRole('region', { name: 'activity_bar_region_label' });

describe('ActivityDashboardPage', () => {
  beforeEach(() => {
    document.title = 'EthicApp';
    installMatchMedia(1920);
    // These tests read the table: the teacher chose Por participante (#1532).
    vi.stubGlobal('localStorage', storageWithResultsView(RESULTS_VIEWS.PARTICIPANTS));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the activity\'s bar, the rail and the main tabs, titled by the activity', async () => {
    const { unmount } = renderPage();

    await waitFor(() => expect(within(bar()).getByRole('heading', { level: 2 })).toHaveTextContent('Ética en la práctica'));
    expect(within(bar()).getByRole('button', { name: 'start_next_phase_button' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'dashboard_rail_label' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'responses_title_text' })).toHaveAttribute('aria-selected', 'true');
    expect(document.title).toBe('Ética en la práctica · Sección 3 – EthicApp');

    unmount();
    expect(document.title).toBe('EthicApp');
  });

  it('asks to start the activity before any phase started', async () => {
    renderPage({
      change: (server) => {
        server.descriptor = { ...server.descriptor, status: 'initiated', currentPhase: null, phases: [] };
        server.phases = [];
        server.responses = [];
      }
    });

    await waitFor(() => expect(screen.getByRole('tabpanel', { name: 'responses_title_text' }))
      .toHaveTextContent('start_activity_instructions_text'));
  });

  it('shows the selected phase\'s responses as they arrive, and pseudonyms while names are hidden', async () => {
    const { socket } = renderPage();
    const responses = screen.getByRole('tabpanel', { name: 'responses_title_text' });
    const table = await within(responses).findByRole('table');
    const row = (name) => within(table).getByRole('cell', { name }).closest('tr');

    // The current phase, a team phase: its members, then its group's row.
    expect(within(responses).getByRole('heading', { level: 3, name: 'dashboard_phase_name' })).toBeInTheDocument();
    expect(row('group_label 1')).toBeInTheDocument();
    expect(within(row('Beto')).getByText('2')).toBeInTheDocument();

    act(() => socket.serverEmit('onResponseSubmitted', { ...response(90, 2, 5), phaseId: 41 }));
    await waitFor(() => expect(within(row('Beto')).getByText('5')).toBeInTheDocument());

    const hideNames = within(responses).getByRole('switch', { name: 'dashboard_hide_names' });
    expect(hideNames).not.toBeChecked();
    fireEvent.click(hideNames);

    await waitFor(() => expect(within(table).getAllByRole('cell', { name: 'dashboard_hidden_name_member' }))
      .toHaveLength(2));
    expect(within(table).queryByRole('cell', { name: 'Ana' })).toBeNull();
    expect(row('group_label 1')).toBeInTheDocument();
  });

  it('moves the table to the phase selected in the navigator, and to each new phase', async () => {
    const { server, socket } = renderPage();
    const responses = screen.getByRole('tabpanel', { name: 'responses_title_text' });
    const table = await within(responses).findByRole('table');
    expect(within(table).getByRole('cell', { name: 'group_label 1' })).toBeInTheDocument();
    act(() => socket.simulateConnect());

    const navigator = within(screen.getByRole('complementary', { name: 'dashboard_rail_label' }))
      .getByRole('region', { name: 'dashboard_phases_title' });
    const phases = () => within(navigator).getAllByRole('button');
    expect(phases()).toHaveLength(3);
    expect(phases()[1]).toHaveAttribute('aria-current', 'true');
    expect(phases()[2]).toBeDisabled();

    // Phase 1, an individual phase: no group rows, Ana's earlier answer.
    fireEvent.click(phases()[0]);
    await waitFor(() => expect(within(responses).queryByRole('cell', { name: 'group_label 1' })).toBeNull());
    expect(phases()[0]).toHaveAttribute('aria-current', 'true');
    const anaRow = within(responses).getByRole('cell', { name: 'Ana' }).closest('tr');
    expect(within(anaRow).getByText('2')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'dashboard_phases_title' })).toBeNull();

    // A phase start selects the new phase, here a team phase again.
    server.startPhase3();
    act(() => socket.serverEmit('onPhaseTransition', {
      sessionId: 10, phaseId: 42, phaseNumber: 3, reason: 'teacher'
    }));
    await waitFor(() => expect(phases()[2]).toHaveAttribute('aria-current', 'true'));
    expect(phases()[2]).toBeEnabled();
    await waitFor(() => expect(within(responses).getByRole('cell', { name: 'group_label 1' })).toBeInTheDocument());
  });

  it('opens a row in the side panel next to the live table, folding the rail at 1366 px', async () => {
    installMatchMedia(1366);
    const { container, server, socket, client } = renderPage();
    client.handlers['GET /chat_rooms/88/messages'] = () => ({ chat_messages: [] });
    const responses = screen.getByRole('tabpanel', { name: 'responses_title_text' });
    const table = await within(responses).findByRole('table');
    act(() => socket.simulateConnect());
    const grid = container.querySelector('.activity-dashboard-grid');
    expect(screen.getByRole('complementary', { name: 'dashboard_rail_label' }))
      .toContainElement(screen.getByRole('region', { name: 'dashboard_phases_title' }));

    fireEvent.click(within(table).getByRole('cell', { name: 'Ana' }).closest('tr'));

    expect(screen.getByRole('complementary', { name: 'answerOf Ana' })).toBeInTheDocument();
    expect(grid).toHaveClass('activity-dashboard-with-panel', 'activity-dashboard-rail-folded');
    expect(screen.getByRole('navigation', { name: 'dashboard_phases_title' })).toBeInTheDocument();
    expect(table).toBeInTheDocument();

    // The group's panel, then the next phase, which closes it.
    fireEvent.click(within(table).getByRole('cell', { name: 'group_label 1' }).closest('tr'));
    expect(screen.getByRole('complementary', { name: 'group_label 1 · dashboard_phase_pill' })).toBeInTheDocument();
    server.startPhase3();
    act(() => socket.serverEmit('onPhaseTransition', {
      sessionId: 10, phaseId: 42, phaseNumber: 3, reason: 'teacher'
    }));

    await waitFor(() => expect(screen.queryByRole('complementary', { name: /dashboard_phase_pill/ })).toBeNull());
    expect(grid).not.toHaveClass('activity-dashboard-with-panel');
    expect(grid).not.toHaveClass('activity-dashboard-rail-folded');
  });

  it('keeps the rail next to the side panel from 1600 px, and closes the panel on another tab', async () => {
    const { container } = renderPage();
    const responses = screen.getByRole('tabpanel', { name: 'responses_title_text' });
    const table = await within(responses).findByRole('table');
    const grid = container.querySelector('.activity-dashboard-grid');

    fireEvent.click(within(table).getByRole('cell', { name: 'Beto' }).closest('tr'));
    expect(screen.getByRole('complementary', { name: 'answerOf Beto' })).toBeInTheDocument();
    expect(grid).toHaveClass('activity-dashboard-with-panel');
    expect(grid).not.toHaveClass('activity-dashboard-rail-folded');

    fireEvent.click(screen.getByRole('tab', { name: 'activity_design_tab_title' }));
    expect(screen.queryByRole('complementary', { name: 'answerOf Beto' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'responses_title_text' }));
    expect(screen.queryByRole('complementary', { name: 'answerOf Beto' })).toBeNull();
  });

  it('shows the phases as pills above the tabs and the cards as sections below 1200 px', async () => {
    installMatchMedia(1024);
    renderPage();
    const responses = screen.getByRole('tabpanel', { name: 'responses_title_text' });
    await within(responses).findByRole('table');

    const pills = screen.getByRole('navigation', { name: 'dashboard_phases_title' });
    expect(pills.compareDocumentPosition(screen.getByRole('tablist'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByRole('region', { name: 'dashboard_phases_title' })).toBeNull();
    const sections = screen.getByRole('complementary', { name: 'dashboard_sections_label' });
    expect(within(sections).getByRole('button', { name: /^dashboard_this_phase_title/ }))
      .toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(within(pills).getAllByRole('button')[0]);
    await waitFor(() => expect(within(responses).queryByRole('cell', { name: 'group_label 1' })).toBeNull());
    expect(within(pills).getAllByRole('button')[0]).toHaveAttribute('aria-current', 'true');
  });

  it('keeps the rail\'s cards as they were when the window crosses 1200 px', async () => {
    const media = installMatchMedia(1920);
    renderPage();
    await within(screen.getByRole('tabpanel', { name: 'responses_title_text' })).findByRole('table');
    const activityCard = () => screen.getByRole('button', { name: /^dashboard_activity_card_title/ });

    fireEvent.click(activityCard());
    expect(activityCard()).toHaveAttribute('aria-expanded', 'true');

    act(() => media.resize(1024));
    const sections = screen.getByRole('complementary', { name: 'dashboard_sections_label' });
    expect(within(sections).getByRole('button', { name: /^dashboard_activity_card_title/ }))
      .toHaveAttribute('aria-expanded', 'true');

    act(() => media.resize(1920));
    expect(screen.getByRole('complementary', { name: 'dashboard_rail_label' })).toBeInTheDocument();
    expect(activityCard()).toHaveAttribute('aria-expanded', 'true');
  });

  it('goes back to the responses, and says so, when the deadline starts the next phase', async () => {
    const { server, socket } = renderPage();
    await waitFor(() => expect(within(bar()).getByRole('heading', { level: 2 })).toHaveTextContent('Ética'));
    act(() => socket.simulateConnect());

    fireEvent.click(screen.getByRole('tab', { name: 'activity_design_tab_title' }));
    server.startPhase3();
    act(() => socket.serverEmit('onPhaseTransition', {
      sessionId: 10, phaseId: 42, phaseNumber: 3, reason: 'deadline'
    }));

    await waitFor(() => expect(screen.getByText('dashboard_phase_deadline_advanced_toast')).toBeInTheDocument());
    expect(screen.getByRole('tab', { name: 'responses_title_text' })).toHaveAttribute('aria-selected', 'true');
  });

  it.each(['abc', '0', '1.5'])('shows "page not found" for the id %j', (id) => {
    renderPage({ path: `/activities/${id}` });

    expect(screen.getByRole('heading', { name: 'resource_not_found' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'activity_bar_region_label' })).toBeNull();
  });

  it('shows "page not found" for an activity the teacher cannot open', async () => {
    renderPage({
      change: (server) => {
        Object.defineProperty(server, 'users', {
          get() {
            throw refusal(404, { error: 'Session not found.' });
          }
        });
      }
    });

    expect(await screen.findByRole('heading', { name: 'resource_not_found' })).toBeInTheDocument();
  });

  it('says so when the activity cannot be read for another reason', async () => {
    renderPage({
      change: (server) => {
        Object.defineProperty(server, 'users', {
          get() {
            throw refusal(500, null);
          }
        });
      }
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('dashboard_load_failed');
  });
});
