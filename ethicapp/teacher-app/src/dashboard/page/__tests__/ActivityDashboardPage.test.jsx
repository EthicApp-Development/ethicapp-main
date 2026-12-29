import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSocket } from '../../../realtime/__tests__/fakeSocket.js';
import { TeacherRealtimeContext } from '../../../realtime/TeacherRealtimeContext.js';
import { createTeacherRealtime } from '../../../realtime/teacherRealtime.js';
import { createFakeApiClient, createServer, refusal, response } from '../../state/__tests__/activityFixtures.js';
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
