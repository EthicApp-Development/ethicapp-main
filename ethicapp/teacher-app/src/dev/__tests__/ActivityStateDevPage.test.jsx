import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeApiClient, createServer, response } from '../../dashboard/state/__tests__/activityFixtures.js';
import { createFakeSocket } from '../../realtime/__tests__/fakeSocket.js';
import { TeacherRealtimeContext } from '../../realtime/TeacherRealtimeContext.js';
import { createTeacherRealtime } from '../../realtime/teacherRealtime.js';
import ActivityStateDevPage from '../ActivityStateDevPage.jsx';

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

function renderPage() {
  const server = createServer();
  const client = createFakeApiClient(server);
  stubFetch(client);
  const socket = createFakeSocket();
  const realtime = createTeacherRealtime({
    connect: () => socket,
    checkSession: async () => ({}),
    logger: { warn: vi.fn(), error: vi.fn() }
  });
  render(
    <TeacherRealtimeContext.Provider value={realtime}>
      <MemoryRouter initialEntries={['/dev/activity/10']}>
        <Routes>
          <Route path="dev/activity/:id" element={<ActivityStateDevPage />} />
        </Routes>
      </MemoryRouter>
    </TeacherRealtimeContext.Provider>
  );
  return { server, client, socket };
}

describe('ActivityStateDevPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the activity\'s state and follows a response, a participant and a phase start', async () => {
    const { server, client, socket } = renderPage();

    await waitFor(() => expect(screen.getByTestId('load-status')).toHaveTextContent('ready'));
    expect(screen.getByTestId('current-phase')).toHaveTextContent('41');
    expect(screen.getByTestId('student-count')).toHaveTextContent('2');
    const table = () => within(screen.getByTestId('phase-rows'));
    expect(table().getByText('group_label 1')).toBeInTheDocument();

    act(() => socket.serverEmit('onStudentJoined', { id: 3, name: 'Carla', role: 'A' }));
    expect(screen.getByTestId('student-count')).toHaveTextContent('3');
    expect(within(screen.getByTestId('participants')).getByText('Carla (id 3, role A)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Phase 1 (individual)' }));
    act(() => socket.serverEmit('onResponseSubmitted', { ...response(80, 2, 5), phaseId: 40 }));
    const betoRow = table().getByText('Beto').closest('tr');
    expect(within(betoRow).getByText('5')).toBeInTheDocument();

    client.handlers['POST /activities/10/phases/next'] = () => {
      server.startPhase3();
      return { status: 'ok', phase: { id: 42, number: 3 } };
    };
    fireEvent.click(screen.getByRole('button', { name: 'Start next phase' }));
    await waitFor(() => expect(screen.getByTestId('last-action')).toHaveTextContent('Start next phase: started phaseId=42'));
    expect(screen.getByTestId('current-phase')).toHaveTextContent('42');
    expect(screen.getByRole('button', { name: 'Phase 3 (team)' })).toHaveClass('btn-primary');
  });

  it('shows pseudonyms while names are hidden', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('load-status')).toHaveTextContent('ready'));

    fireEvent.click(screen.getByRole('button', { name: 'Phase 1 (individual)' }));
    fireEvent.click(screen.getByLabelText('Hide names'));

    await waitFor(() => expect(screen.getAllByText('dashboard_hidden_name_participant')).toHaveLength(2));
  });
});
