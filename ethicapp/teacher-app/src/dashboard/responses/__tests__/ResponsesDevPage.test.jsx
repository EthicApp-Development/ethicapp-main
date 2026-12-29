// The development page of the response table (#1529).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeApiClient, createServer } from '../../state/__tests__/activityFixtures.js';
import { createFakeSocket } from '../../../realtime/__tests__/fakeSocket.js';
import { TeacherRealtimeContext } from '../../../realtime/TeacherRealtimeContext.js';
import { createTeacherRealtime } from '../../../realtime/teacherRealtime.js';
import ResponsesDevPage from '../dev/ResponsesDevPage.jsx';

// The page's fetch, answered by the fake API client over the fake server.
function stubFetch(client) {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    try {
      const body = await client.get(url);
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    } catch (error) {
      return new Response(JSON.stringify(error.body ?? {}), { status: error.status ?? 500 });
    }
  }));
}

describe('ResponsesDevPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the selected phase\'s table and highlights an opened row', async () => {
    stubFetch(createFakeApiClient(createServer()));
    const realtime = createTeacherRealtime({
      connect: () => createFakeSocket(),
      checkSession: async () => ({}),
      logger: { warn: vi.fn(), error: vi.fn() }
    });
    render(
      <TeacherRealtimeContext.Provider value={realtime}>
        <MemoryRouter initialEntries={['/dev/activity/10/responses']}>
          <Routes>
            <Route path="dev/activity/:id/responses" element={<ResponsesDevPage />} />
          </Routes>
        </MemoryRouter>
      </TeacherRealtimeContext.Provider>
    );

    // Outside the app's i18n provider, keys show as they are.
    expect(await screen.findByRole('cell', { name: 'group_label 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Phase 1 (individual)' }));
    await waitFor(() => expect(screen.queryByRole('cell', { name: 'group_label 1' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('cell', { name: 'Beto' }));

    expect(screen.getByTestId('opened-row')).toHaveTextContent('participant 2');
    expect(screen.getByRole('cell', { name: 'Beto' }).closest('tr')).toHaveClass('responses-row-highlighted');
  });
});
