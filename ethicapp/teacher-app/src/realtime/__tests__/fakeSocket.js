// A Socket.IO client socket for tests: `on`, `off`, `onAny`, `offAny` and
// `emit` as the real one, plus `serverEmit` (an event from the server) and
// `simulate*` for the connection's lifecycle. `emitted` records what the
// client sent.
export function createFakeSocket() {
  const listeners = new Map();
  const anyListeners = new Set();
  const emitted = [];

  function fire(eventName, ...args) {
    Array.from(listeners.get(eventName) ?? []).forEach((listener) => listener(...args));
  }

  return {
    connected: false,
    emitted,
    on(eventName, listener) {
      if (!listeners.has(eventName)) {
        listeners.set(eventName, new Set());
      }
      listeners.get(eventName).add(listener);
      return this;
    },
    off(eventName, listener) {
      listeners.get(eventName)?.delete(listener);
      return this;
    },
    onAny(listener) {
      anyListeners.add(listener);
      return this;
    },
    offAny(listener) {
      anyListeners.delete(listener);
      return this;
    },
    emit(eventName, ...args) {
      emitted.push([eventName, ...args.filter((arg) => typeof arg !== 'function')]);
      return this;
    },
    listenerCount(eventName) {
      return listeners.get(eventName)?.size ?? 0;
    },
    serverEmit(eventName, ...args) {
      Array.from(anyListeners).forEach((listener) => listener(eventName, ...args));
      fire(eventName, ...args);
    },
    simulateConnect() {
      this.connected = true;
      fire('connect');
    },
    simulateDisconnect(reason = 'transport close') {
      this.connected = false;
      fire('disconnect', reason);
    },
    simulateConnectError(error = new Error('xhr poll error')) {
      this.connected = false;
      fire('connect_error', error);
    }
  };
}
