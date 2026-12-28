import { act, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  useTeacherConnectionState,
  useTeacherRoom,
  useTeacherSocketEvent,
  useTeacherSocketReconnect
} from '../hooks.js';
import { TeacherRealtimeContext } from '../TeacherRealtimeContext.js';
import { createTeacherRealtime } from '../teacherRealtime.js';
import { TEACHER_ROOMS, TEACHER_SOCKET_EVENTS } from '../teacherSocketEvents.js';
import { createFakeSocket } from './fakeSocket.js';

function setup() {
  const socket = createFakeSocket();
  const realtime = createTeacherRealtime({
    connect: () => socket,
    checkSession: async () => ({ success: true }),
    logger: { warn: vi.fn(), error: vi.fn() }
  });
  const wrapper = ({ children }) => (
    <TeacherRealtimeContext.Provider value={realtime}>{children}</TeacherRealtimeContext.Provider>
  );
  return { socket, realtime, wrapper };
}

describe('useTeacherSocketEvent', () => {
  it('subscribes on mount, calls the latest handler, and unsubscribes on unmount', () => {
    const { socket, wrapper } = setup();
    const first = vi.fn();
    const second = vi.fn();

    const { rerender, unmount } = renderHook(
      ({ handler }) => useTeacherSocketEvent(TEACHER_SOCKET_EVENTS.STUDENT_JOINED, handler),
      { wrapper, initialProps: { handler: first } }
    );
    act(() => socket.serverEmit('onStudentJoined', { name: 'Ada' }));
    rerender({ handler: second });
    act(() => socket.serverEmit('onStudentJoined', { name: 'Grace' }));

    expect(first).toHaveBeenCalledExactlyOnceWith({ name: 'Ada' });
    expect(second).toHaveBeenCalledExactlyOnceWith({ name: 'Grace' });
    expect(socket.listenerCount('onStudentJoined')).toBe(1);

    unmount();
    expect(socket.listenerCount('onStudentJoined')).toBe(0);
  });

  it('keeps receiving after a reconnection', () => {
    const { socket, wrapper } = setup();
    const handler = vi.fn();
    renderHook(() => useTeacherSocketEvent(TEACHER_SOCKET_EVENTS.PHASE_TRANSITION, handler), { wrapper });

    act(() => {
      socket.simulateConnect();
      socket.simulateDisconnect();
      socket.simulateConnect();
      socket.serverEmit('onPhaseTransition', { sessionId: 4, phaseNumber: 2 });
    });

    expect(handler).toHaveBeenCalledExactlyOnceWith({ sessionId: 4, phaseNumber: 2 });
  });

  it('moves the subscription when the event changes, and subscribes to nothing without one', () => {
    const { socket, wrapper } = setup();

    const { rerender } = renderHook(({ eventName }) => useTeacherSocketEvent(eventName, () => {}), {
      wrapper,
      initialProps: { eventName: 'onPhaseClock' }
    });
    rerender({ eventName: 'onActivityFinished' });
    expect(socket.listenerCount('onPhaseClock')).toBe(0);
    expect(socket.listenerCount('onActivityFinished')).toBe(1);

    rerender({ eventName: null });
    expect(socket.listenerCount('onActivityFinished')).toBe(0);
  });
});

describe('useTeacherRoom', () => {
  it('joins while mounted, again after a reconnect, and leaves on unmount', () => {
    const { socket, wrapper } = setup();

    const { unmount } = renderHook(() => useTeacherRoom(TEACHER_ROOMS.SESSION, 4), { wrapper });
    act(() => {
      socket.simulateConnect();
      socket.simulateDisconnect();
      socket.simulateConnect();
    });
    unmount();

    expect(socket.emitted).toEqual([['joinSession', 4], ['joinSession', 4], ['leaveSession', 4]]);
  });

  it('keeps a room two components hold until both unmount', () => {
    const { socket, wrapper } = setup();

    const first = renderHook(() => useTeacherRoom(TEACHER_ROOMS.GROUP_CHAT, 12), { wrapper });
    const second = renderHook(() => useTeacherRoom(TEACHER_ROOMS.GROUP_CHAT, 12), { wrapper });
    first.unmount();
    expect(socket.emitted).toEqual([['joinGroupChat', 12]]);

    second.unmount();
    expect(socket.emitted).toEqual([['joinGroupChat', 12], ['leaveGroupChat', 12]]);
  });

  it('changes rooms when the id changes, and holds none without one', () => {
    const { socket, wrapper } = setup();

    const { rerender } = renderHook(({ id }) => useTeacherRoom(TEACHER_ROOMS.SESSION, id), {
      wrapper,
      initialProps: { id: null }
    });
    rerender({ id: 4 });
    rerender({ id: 5 });

    expect(socket.emitted).toEqual([['joinSession', 4], ['leaveSession', 4], ['joinSession', 5]]);
  });
});

describe('useTeacherSocketReconnect', () => {
  it('calls the listener after each reconnect while mounted', () => {
    const { socket, wrapper } = setup();
    const listener = vi.fn();

    const { unmount } = renderHook(() => useTeacherSocketReconnect(listener), { wrapper });
    act(() => {
      socket.simulateConnect();
      socket.simulateConnect();
    });
    unmount();
    act(() => socket.simulateConnect());

    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('useTeacherConnectionState', () => {
  function Status() {
    const { status, issue } = useTeacherConnectionState();
    return <p>{`${status} ${issue?.kind ?? 'none'}`}</p>;
  }

  it('renders the socket\'s status as it changes', () => {
    const { socket, wrapper } = setup();

    render(<Status />, { wrapper });
    expect(screen.getByText('connecting none')).toBeInTheDocument();

    act(() => socket.simulateConnect());
    expect(screen.getByText('connected none')).toBeInTheDocument();

    act(() => socket.simulateDisconnect());
    expect(screen.getByText('disconnected none')).toBeInTheDocument();
  });
});
