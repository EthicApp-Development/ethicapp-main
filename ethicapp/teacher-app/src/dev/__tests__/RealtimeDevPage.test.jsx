import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeSocket } from '../../realtime/__tests__/fakeSocket.js';
import { TeacherRealtimeContext } from '../../realtime/TeacherRealtimeContext.js';
import { createTeacherRealtime } from '../../realtime/teacherRealtime.js';
import RealtimeDevPage from '../RealtimeDevPage.jsx';

function renderPage() {
  const socket = createFakeSocket();
  const realtime = createTeacherRealtime({
    connect: () => socket,
    checkSession: async () => ({}),
    logger: { warn: vi.fn(), error: vi.fn() }
  });
  render(
    <TeacherRealtimeContext.Provider value={realtime}>
      <RealtimeDevPage />
    </TeacherRealtimeContext.Provider>
  );
  return socket;
}

describe('RealtimeDevPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the connection state, the profile, the joined room and the events received', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ success: true, data: { id: 3, name: 'Ada Lovelace', role: 'P' } }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    )));
    const socket = renderPage();

    expect(await screen.findByText('GET /users/profile: Ada Lovelace (id 3, role P)')).toBeInTheDocument();
    expect(screen.getByTestId('connection-status')).toHaveTextContent('connecting');

    act(() => socket.simulateConnect());
    expect(screen.getByTestId('connection-status')).toHaveTextContent('connected');

    fireEvent.change(screen.getByLabelText('Session id'), { target: { value: '42' } });
    fireEvent.submit(screen.getByLabelText('Session id').closest('form'));
    expect(socket.emitted).toContainEqual(['joinSession', 42]);

    act(() => socket.serverEmit('onStudentJoined', { name: 'Grace', role: 'A' }));
    expect(screen.getByText('onStudentJoined')).toBeInTheDocument();
    expect(screen.getByText('{"name":"Grace","role":"A"}')).toBeInTheDocument();
    expect(screen.getByText('(participants joined: 1)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(socket.emitted).toContainEqual(['leaveSession', 42]);
  });
});
