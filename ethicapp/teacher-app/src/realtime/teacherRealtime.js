// The teacher app's Socket.IO client for the /teacher namespace (#1510, epic
// #1501): one socket per page, opened on first use, with its rooms, its event
// subscriptions and its connection state.
//
// The socket authenticates as the AngularJS dashboard's did (its
// SocketService, removed in #1535): it connects to /teacher on the page's origin, at Socket.IO's default
// path (/socket.io/), and the browser sends the session cookie with the
// handshake. The server runs the Express session on every Engine.IO request
// and admits only role "P" (backend/config/socket.config.js), so an
// impersonating administrator connects as the teacher.
//
// The connection state is `{ status, issue }`: `status` is one of
// CONNECTION_STATUS, and `issue`, set by the shared connection monitor after
// a failed connection, is `{ kind, requestId }` with a kind of
// API_ERROR_KINDS, or null. An expired session sets no issue: the session
// check goes through the API client, which starts the expiry flow.
import { createRealtimeConnectionMonitor } from '@ethicapp/shared/realtime/realtimeConnectionMonitor.js';
import { classifyApiError } from '../api/apiError.js';
import { createRoomTracker } from './roomTracker.js';

export const TEACHER_NAMESPACE = '/teacher';

export const CONNECTION_STATUS = Object.freeze({
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected'
});

/**
 * @param {object} options
 * @param {() => import('socket.io-client').Socket} options.connect - Opens the
 *     socket; called once, on first use.
 * @param {() => Promise<unknown>} options.checkSession - A call that succeeds
 *     while the session is valid, made through the API client.
 * @param {(error: unknown) => { kind: string, requestId: string|null }} [options.classifyError]
 * @param {Pick<Console, 'warn' | 'error'>} [options.logger]
 */
export function createTeacherRealtime({
  connect,
  checkSession,
  classifyError = classifyApiError,
  logger = console
}) {
  let socket = null;
  let rooms = null;
  let state = Object.freeze({ status: CONNECTION_STATUS.CONNECTING, issue: null });
  const stateListeners = new Set();

  function setState(patch) {
    const next = { ...state, ...patch };

    if (next.status === state.status && next.issue === state.issue) {
      return;
    }

    state = Object.freeze(next);
    Array.from(stateListeners).forEach((listener) => listener());
  }

  function ensureSocket() {
    if (socket) {
      return socket;
    }

    socket = connect();
    // Registered first, so the rooms are joined again before anything else
    // hears of a reconnect.
    rooms = createRoomTracker(socket, { logger });

    const monitor = createRealtimeConnectionMonitor({
      checkSession,
      classifyError,
      onIssue: (issue) => setState({ issue }),
      onRecovered: () => setState({ issue: null })
    });

    socket.on('connect', () => {
      monitor.handleConnect();
      setState({ status: CONNECTION_STATUS.CONNECTED });
    });
    socket.on('disconnect', () => {
      setState({ status: CONNECTION_STATUS.DISCONNECTED });
    });
    socket.on('connect_error', () => {
      setState({ status: CONNECTION_STATUS.DISCONNECTED });
      monitor.handleConnectError();
    });

    return socket;
  }

  return {
    /**
     * Calls `handler` with each `eventName` event until the returned function
     * is called. A subscription outlives reconnections: the client keeps its
     * listeners on the same socket.
     * @returns {() => void}
     */
    subscribe(eventName, handler) {
      const target = ensureSocket();
      target.on(eventName, handler);
      return () => {
        target.off(eventName, handler);
      };
    },

    /**
     * Calls `handler(eventName, ...args)` with every event, for the
     * development page.
     * @returns {() => void}
     */
    subscribeAny(handler) {
      const target = ensureSocket();
      target.onAny(handler);
      return () => {
        target.offAny(handler);
      };
    },

    /**
     * Holds a room (one of TEACHER_ROOMS) until the returned function is
     * called; joined again after each reconnect.
     * @returns {() => void}
     */
    joinRoom(room, roomId) {
      ensureSocket();
      return rooms.join(room, roomId);
    },

    /** The rooms held now. */
    rooms() {
      return rooms ? rooms.rooms() : [];
    },

    /**
     * Calls `listener` after each reconnect, once the rooms are joined again,
     * so it can reload what it may have missed.
     * @returns {() => void}
     */
    onReconnect(listener) {
      ensureSocket();
      return rooms.onReconnect(listener);
    },

    /**
     * Sends a best-effort event, such as the composing signal (#1200), only
     * while connected: it is never buffered. Returns whether it was sent.
     */
    emitIfConnected(eventName, payload) {
      const target = ensureSocket();

      if (target.connected !== true) {
        return false;
      }

      target.emit(eventName, payload);
      return true;
    },

    getConnectionState() {
      return state;
    },

    /** For useSyncExternalStore; opens the socket. */
    subscribeConnectionState(listener) {
      ensureSocket();
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    }
  };
}
