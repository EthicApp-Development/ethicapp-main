import { describe, expect, it, vi } from 'vitest';
import { API_ERROR_KINDS, ApiError } from '../../api/apiError.js';
import { CONNECTION_STATUS, createTeacherRealtime } from '../teacherRealtime.js';
import { TEACHER_ROOMS, TEACHER_SOCKET_EVENTS } from '../teacherSocketEvents.js';
import { createFakeSocket } from './fakeSocket.js';

function setup({ checkSession = vi.fn(async () => ({ success: true })) } = {}) {
  const socket = createFakeSocket();
  const connect = vi.fn(() => socket);
  const logger = { warn: vi.fn(), error: vi.fn() };
  const realtime = createTeacherRealtime({ connect, checkSession, logger });
  return { socket, connect, realtime, checkSession, logger };
}

// Lets the monitor's session check settle.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createTeacherRealtime socket', () => {
  it('opens one socket, on first use', () => {
    const { connect, realtime } = setup();

    expect(connect).not.toHaveBeenCalled();
    realtime.subscribe(TEACHER_SOCKET_EVENTS.STUDENT_JOINED, () => {});
    realtime.joinRoom(TEACHER_ROOMS.SESSION, 4);

    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('delivers events until the subscription is stopped, across reconnections', () => {
    const { socket, realtime } = setup();
    const handler = vi.fn();

    const unsubscribe = realtime.subscribe(TEACHER_SOCKET_EVENTS.PHASE_CLOCK, handler);
    socket.simulateConnect();
    socket.serverEmit('onPhaseClock', { sessionId: 4 });
    socket.simulateDisconnect();
    socket.simulateConnect();
    socket.serverEmit('onPhaseClock', { sessionId: 4, finished: true });
    unsubscribe();
    socket.serverEmit('onPhaseClock', { sessionId: 4 });

    expect(handler.mock.calls).toEqual([[{ sessionId: 4 }], [{ sessionId: 4, finished: true }]]);
    expect(socket.listenerCount('onPhaseClock')).toBe(0);
  });

  it('hands every event to an any-event subscriber until it stops', () => {
    const { socket, realtime } = setup();
    const handler = vi.fn();

    const stop = realtime.subscribeAny(handler);
    socket.serverEmit('onStudentJoined', { name: 'Ada' });
    stop();
    socket.serverEmit('onStudentJoined', { name: 'Grace' });

    expect(handler.mock.calls).toEqual([['onStudentJoined', { name: 'Ada' }]]);
  });

  it('sends a best-effort event only while connected', () => {
    const { socket, realtime } = setup();

    expect(realtime.emitIfConnected('chatComposing', { chatRoomId: 1, kind: 'composing' })).toBe(false);
    socket.simulateConnect();
    expect(realtime.emitIfConnected('chatComposing', { chatRoomId: 1, kind: 'composing' })).toBe(true);

    expect(socket.emitted).toEqual([['chatComposing', { chatRoomId: 1, kind: 'composing' }]]);
  });
});

describe('createTeacherRealtime rooms', () => {
  it('joins a room once for several holders and leaves it with the last one', () => {
    const { socket, realtime } = setup();

    const releaseFirst = realtime.joinRoom(TEACHER_ROOMS.SESSION, 4);
    const releaseSecond = realtime.joinRoom(TEACHER_ROOMS.SESSION, 4);
    releaseFirst();
    releaseFirst();
    expect(socket.emitted).toEqual([['joinSession', 4]]);

    releaseSecond();
    expect(socket.emitted).toEqual([['joinSession', 4], ['leaveSession', 4]]);
    expect(realtime.rooms()).toEqual([]);
  });

  it('joins the held rooms again on each reconnect, not on the first connect, then tells the listeners', () => {
    const { socket, realtime } = setup();
    const order = [];
    realtime.joinRoom(TEACHER_ROOMS.SESSION, 4);
    const releaseGroup = realtime.joinRoom(TEACHER_ROOMS.GROUP_CHAT, 12);
    realtime.joinRoom(TEACHER_ROOMS.GROUP_CHAT, 13)();
    realtime.onReconnect(() => order.push(socket.emitted.length));

    socket.simulateConnect();
    expect(socket.emitted).toHaveLength(4);
    expect(order).toEqual([]);

    socket.simulateDisconnect();
    socket.simulateConnect();
    expect(socket.emitted.slice(4)).toEqual([['joinSession', 4], ['joinGroupChat', 12]]);
    expect(order).toEqual([6]);

    releaseGroup();
    socket.simulateDisconnect();
    socket.simulateConnect();
    expect(socket.emitted.slice(7)).toEqual([['joinSession', 4]]);
  });

  it('logs a join the server refuses', () => {
    const socket = createFakeSocket();
    const logger = { warn: vi.fn(), error: vi.fn() };
    socket.emit = (eventName, roomId, ack) => ack({ ok: false, error: 'forbidden' });
    const realtime = createTeacherRealtime({ connect: () => socket, checkSession: async () => ({}), logger });

    realtime.joinRoom(TEACHER_ROOMS.SESSION, 99);

    expect(logger.warn).toHaveBeenCalledWith('[teacher socket] joinSession 99 refused: forbidden');
  });

  it('stops a reconnect listener and survives one that throws', () => {
    const { socket, realtime, logger } = setup();
    const stopped = vi.fn();
    const kept = vi.fn();
    realtime.onReconnect(() => {
      throw new Error('boom');
    });
    realtime.onReconnect(stopped)();
    realtime.onReconnect(kept);

    socket.simulateConnect();
    socket.simulateConnect();

    expect(stopped).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});

describe('createTeacherRealtime connection state', () => {
  it('follows the socket and tells its subscribers', () => {
    const { socket, realtime } = setup();
    const listener = vi.fn();

    realtime.subscribeConnectionState(listener);
    expect(realtime.getConnectionState()).toEqual({ status: CONNECTION_STATUS.CONNECTING, issue: null });

    socket.simulateConnect();
    expect(realtime.getConnectionState().status).toBe(CONNECTION_STATUS.CONNECTED);
    socket.simulateDisconnect();
    expect(realtime.getConnectionState().status).toBe(CONNECTION_STATUS.DISCONNECTED);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('reports an issue after a failed connection with a valid session, and clears it on connect', async () => {
    const { socket, realtime, checkSession } = setup();
    realtime.subscribeConnectionState(() => {});

    socket.simulateConnectError();
    socket.simulateConnectError();
    await settle();
    expect(checkSession).toHaveBeenCalledTimes(1);
    expect(realtime.getConnectionState()).toEqual({
      status: CONNECTION_STATUS.DISCONNECTED,
      issue: { kind: API_ERROR_KINDS.UNAVAILABLE, requestId: null }
    });

    socket.simulateConnect();
    expect(realtime.getConnectionState()).toEqual({ status: CONNECTION_STATUS.CONNECTED, issue: null });
  });

  it('reports no issue when the session check finds the session expired', async () => {
    const checkSession = vi.fn(async () => {
      throw new ApiError({ kind: API_ERROR_KINDS.EXPIRED, status: 401 });
    });
    const { socket, realtime } = setup({ checkSession });
    realtime.subscribeConnectionState(() => {});

    socket.simulateConnectError();
    await settle();

    expect(realtime.getConnectionState().issue).toBeNull();
  });

  it('carries the request id of an outage found by the session check', async () => {
    const checkSession = vi.fn(async () => {
      throw new ApiError({ kind: API_ERROR_KINDS.UNAVAILABLE, status: 502, requestId: 'req-7' });
    });
    const { socket, realtime } = setup({ checkSession });
    realtime.subscribeConnectionState(() => {});

    socket.simulateConnectError();
    await settle();

    expect(realtime.getConnectionState().issue).toEqual({ kind: 'unavailable', requestId: 'req-7' });
  });
});
