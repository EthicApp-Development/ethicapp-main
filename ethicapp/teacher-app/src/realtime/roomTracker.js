// The rooms the page has joined on its socket, joined again after each
// reconnect (#1116, #1510).
//
// The server forgets a socket's rooms when it disconnects, and a reconnect is
// a new server-side socket, so every room joined and not released is joined
// again on each reconnect, and then the reconnect listeners run, so they can
// read again what they may have missed. The first `connect` is not a
// reconnect: Socket.IO sends the joins emitted before it once it connects.
//
// Unlike the AngularJS dashboard's tracker (socket-rooms.js, removed with it
// in #1535), rooms are counted: several components may hold the same room, and it is
// left only when the last one releases it.

/**
 * @param {{ on: Function, emit: Function }} socket - A Socket.IO client socket.
 * @param {{ logger?: Pick<Console, 'warn' | 'error'> }} [options]
 */
export function createRoomTracker(socket, { logger = console } = {}) {
  // Key: `${joinEvent}:${roomId}`.
  const joined = new Map();
  const reconnectListeners = new Set();
  let connectedBefore = false;

  const roomKey = (room, roomId) => `${room.join}:${String(roomId)}`;

  function emitJoin({ room, roomId }) {
    socket.emit(room.join, roomId, (result) => {
      if (result && result.ok === false) {
        logger.warn(`[teacher socket] ${room.join} ${roomId} refused: ${result.error}`);
      }
    });
  }

  socket.on('connect', () => {
    if (!connectedBefore) {
      connectedBefore = true;
      return;
    }

    joined.forEach(emitJoin);
    Array.from(reconnectListeners).forEach((listener) => {
      try {
        listener();
      } catch (error) {
        logger.error('[teacher socket] A reconnect listener failed.', error);
      }
    });
  });

  return {
    /**
     * Joins `roomId` through `room` (one of TEACHER_ROOMS) unless the page
     * already holds it. Returns the function that releases this hold.
     * @param {{ join: string, leave: string }} room
     * @param {number|string} roomId
     * @returns {() => void}
     */
    join(room, roomId) {
      const key = roomKey(room, roomId);
      const entry = joined.get(key);

      if (entry) {
        entry.holds += 1;
      } else {
        const created = { room, roomId, holds: 1 };
        joined.set(key, created);
        emitJoin(created);
      }

      let released = false;

      return () => {
        if (released) {
          return;
        }

        released = true;
        const current = joined.get(key);
        current.holds -= 1;

        if (current.holds === 0) {
          joined.delete(key);
          socket.emit(room.leave, roomId);
        }
      };
    },

    /**
     * Calls `listener` after each reconnect, once the rooms are joined again.
     * Returns the function that stops it.
     */
    onReconnect(listener) {
      reconnectListeners.add(listener);
      return () => {
        reconnectListeners.delete(listener);
      };
    },

    /** The rooms held now, for tests and the development page. */
    rooms() {
      return Array.from(joined.values()).map(({ room, roomId, holds }) => ({ joinEvent: room.join, roomId, holds }));
    }
  };
}
