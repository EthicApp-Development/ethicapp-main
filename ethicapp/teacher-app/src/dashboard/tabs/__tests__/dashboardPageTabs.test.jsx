// The Caso, Diseño and Participantes tabs on the dashboard page (#1530): the
// page mounts them in its tab set, and leaves the Caso tab out for a design
// without a case.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSocket } from '../../../realtime/__tests__/fakeSocket.js';
import { TeacherRealtimeContext } from '../../../realtime/TeacherRealtimeContext.js';
import { createTeacherRealtime } from '../../../realtime/teacherRealtime.js';
import ActivityDashboardPage from '../../page/ActivityDashboardPage.jsx';
import { installMatchMedia } from '../../page/__tests__/fakeMatchMedia.js';
import { createFakeApiClient, createServer } from '../../state/__tests__/activityFixtures.js';

const CASE = Object.freeze({
  id: 5,
  title: 'El dilema del puente',
  pdfPath: '/uploads/cases/5/case.pdf',
  documentProcessing: { status: 'completed' },
  representations: [
    { rel: 'rendered-image', href: '/uploads/cases/5/pages/1.png', mediaType: 'image/png', pageNumber: 1 }
  ],
  videos: [],
  documents: []
});

function stubFetch(client) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    try {
      const body = await client.get(url);
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    } catch (error) {
      return new Response(JSON.stringify(error.body ?? {}), {
        status: error.status ?? 500,
        headers: { 'content-type': 'application/json' }
      });
    }
  }));
}

function renderPage({ designCase = null } = {}) {
  const server = createServer();
  const client = createFakeApiClient(server);
  client.handlers['GET /activities/10/launch-notice'] = () => ({ servicesNotRunning: [] });
  client.handlers['GET /designs/7/case'] = () => ({ status: 'ok', result: designCase });
  client.handlers['GET /cases/5'] = () => ({ status: 'ok', result: CASE });
  stubFetch(client);
  const socket = createFakeSocket();
  const realtime = createTeacherRealtime({
    connect: () => socket,
    checkSession: async () => ({}),
    logger: { warn: vi.fn(), error: vi.fn() }
  });
  render(
    <TeacherRealtimeContext.Provider value={realtime}>
      <MemoryRouter initialEntries={['/activities/10']}>
        <Routes>
          <Route path="activities/:id" element={<ActivityDashboardPage />} />
        </Routes>
      </MemoryRouter>
    </TeacherRealtimeContext.Provider>
  );
  return { server, client, socket };
}

describe('the dashboard page\'s Caso, Diseño and Participantes tabs', () => {
  beforeEach(() => {
    installMatchMedia(1920);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the design\'s case in the Caso tab', async () => {
    const { client } = renderPage({ designCase: { id: 5, title: 'El dilema del puente', videos: [] } });

    fireEvent.click(await screen.findByRole('tab', { name: 'activity_case_tab_title' }));

    const panel = screen.getByRole('tabpanel', { name: 'activity_case_tab_title' });
    expect(await within(panel).findByRole('img')).toHaveAttribute('src', '/uploads/cases/5/pages/1.png');
    // The rail and the tabs share one read of the design's case.
    expect(client.calls.filter((call) => call === 'GET /designs/7/case')).toHaveLength(1);
  });

  it('leaves the Caso tab out for a design without a case', async () => {
    const { client } = renderPage();

    await screen.findByRole('tab', { name: 'activity_design_tab_title' });
    await waitFor(() => expect(client.calls).toContain('GET /designs/7/case'));
    expect(screen.queryByRole('tab', { name: 'activity_case_tab_title' })).toBeNull();
    expect(client.calls).not.toContain('GET /cases/5');
  });

  it('shows the design\'s phases in the Diseño tab and the participants, live, in Participantes', async () => {
    const { socket } = renderPage();

    fireEvent.click(await screen.findByRole('tab', { name: 'activity_design_tab_title' }));
    const design = screen.getByRole('tabpanel', { name: 'activity_design_tab_title' });
    await waitFor(() => expect(within(design).getAllByRole('article')).toHaveLength(3));

    fireEvent.click(screen.getByRole('tab', { name: 'dashboard_participants_tab' }));
    const participants = screen.getByRole('tabpanel', { name: 'dashboard_participants_tab' });
    expect(within(participants).getByRole('cell', { name: 'Ana' })).toBeInTheDocument();

    act(() => socket.serverEmit('onStudentJoined', { id: 3, name: 'Carla', role: 'A' }));
    expect(await within(participants).findByRole('cell', { name: 'Carla' })).toBeInTheDocument();
  });
});
