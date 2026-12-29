// The React hooks over the activity store (#1526), with a fake API client
// and the fake socket.
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeSocket } from '../../../realtime/__tests__/fakeSocket.js';
import { TeacherRealtimeContext } from '../../../realtime/TeacherRealtimeContext.js';
import { createTeacherRealtime } from '../../../realtime/teacherRealtime.js';
import { ACTIVITY_NOTICES, LOAD_STATUS } from '../activityStore.js';
import {
  useActivityNotice,
  useActivitySnapshot,
  useActivityStore,
  usePseudonymNumbers,
  useSelectedPhase,
  useStartedPhases
} from '../hooks.js';
import { SESSION_ID, createFakeApiClient, createServer } from './activityFixtures.js';

function setup() {
  const server = createServer();
  const client = createFakeApiClient(server);
  const socket = createFakeSocket();
  const realtime = createTeacherRealtime({
    connect: () => socket,
    checkSession: async () => ({}),
    logger: { warn: vi.fn(), error: vi.fn() }
  });
  const wrapper = ({ children }) => (
    <TeacherRealtimeContext.Provider value={realtime}>{children}</TeacherRealtimeContext.Provider>
  );
  return { server, client, socket, wrapper };
}

function useDashboard({ sessionId, api, namesHidden = false, onTransition }) {
  const store = useActivityStore(sessionId, { api });
  const state = useActivitySnapshot(store);
  const startedPhases = useStartedPhases(store);
  const selection = useSelectedPhase(store);
  const numbers = usePseudonymNumbers(store, namesHidden);
  useActivityNotice(store, ACTIVITY_NOTICES.PHASE_TRANSITION, onTransition);
  return { store, state, startedPhases, selection, numbers };
}

describe('the activity state hooks', () => {
  it('load the activity, select the current phase and follow a phase started elsewhere', async () => {
    const { server, client, socket, wrapper } = setup();
    const onTransition = vi.fn();

    const { result, unmount } = renderHook(
      () => useDashboard({ sessionId: SESSION_ID, api: client, onTransition }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.state.status).toBe(LOAD_STATUS.READY));

    expect(result.current.startedPhases.map((phase) => phase.descriptor.id)).toEqual([40, 41]);
    expect(result.current.selection.selectedPhaseId).toBe(41);

    act(() => result.current.selection.selectPhase(40));
    expect(result.current.selection.selectedPhaseId).toBe(40);
    act(() => result.current.selection.selectPhase(99));
    expect(result.current.selection.selectedPhase.descriptor.id).toBe(40);

    server.startPhase3();
    act(() => socket.serverEmit('onPhaseTransition', {
      sessionId: SESSION_ID, phaseId: 42, phaseNumber: 3, reason: 'teacher'
    }));
    await waitFor(() => expect(result.current.selection.selectedPhaseId).toBe(42));
    expect(onTransition).toHaveBeenCalledWith(expect.objectContaining({ phaseId: 42, own: false }));

    unmount();
    expect(socket.emitted.at(-1)).toEqual(['leaveSession', SESSION_ID]);
  });

  it('keep the selection on a restart', async () => {
    const { client, socket, wrapper } = setup();

    const { result } = renderHook(() => useDashboard({ sessionId: SESSION_ID, api: client }), { wrapper });
    await waitFor(() => expect(result.current.state.status).toBe(LOAD_STATUS.READY));
    act(() => result.current.selection.selectPhase(40));

    act(() => socket.serverEmit('onPhaseTransition', {
      sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2, reason: 'restart'
    }));
    await waitFor(() => expect(client.calls.filter((call) => call === 'GET /activities/10/descriptor'))
      .toHaveLength(2));

    expect(result.current.selection.selectedPhaseId).toBe(40);
  });

  it('read the pseudonyms while names are hidden', async () => {
    const { client, wrapper } = setup();

    const { result, rerender } = renderHook(
      ({ namesHidden }) => useDashboard({ sessionId: SESSION_ID, api: client, namesHidden }),
      { wrapper, initialProps: { namesHidden: false } }
    );
    await waitFor(() => expect(result.current.state.status).toBe(LOAD_STATUS.READY));
    expect(client.calls).not.toContain('GET /sessions/10/pseudonyms');

    rerender({ namesHidden: true });
    await waitFor(() => expect(result.current.numbers.get(2)).toBe(4));
  });
});
