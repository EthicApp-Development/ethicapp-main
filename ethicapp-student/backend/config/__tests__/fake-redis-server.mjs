import net from 'node:net';
import { setTimeout } from 'node:timers';

const CRLF = '\r\n';
// Bounds every wait of a test's cleanup, so a cleanup step that cannot finish
// gives up instead of holding the test file open.
const CLEANUP_WAIT_MS = 1000;

// Resolves after `ms` without keeping the process alive on its own.
function unrefDelay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}

// Parses one RESP array of bulk strings, the only shape node-redis sends.
function parseCommand(buffer) {
  let lineEnd = buffer.indexOf(CRLF);
  if (lineEnd < 0) {
    return null;
  }

  const count = Number(buffer.subarray(1, lineEnd).toString());
  const args = [];
  let position = lineEnd + 2;

  for (let index = 0; index < count; index += 1) {
    lineEnd = buffer.indexOf(CRLF, position);
    if (lineEnd < 0) {
      return null;
    }
    const length = Number(buffer.subarray(position + 1, lineEnd).toString());
    const start = lineEnd + 2;
    if (start + length + 2 > buffer.length) {
      return null;
    }
    args.push(buffer.subarray(start, start + length).toString());
    position = start + length + 2;
  }

  return { args, length: position };
}

/**
 * Minimal Redis stand-in for GET/SET/EXPIRE/DEL/PUBLISH. `stall()` keeps every
 * connection open but stops replying, like a Redis process paused with
 * SIGSTOP; `resume()` then applies and answers the held commands in order.
 */
export async function startFakeRedisServer() {
  const data = new Map();
  const published = [];
  const sockets = new Set();
  let held = [];
  let stalled = false;

  const execute = ([name, ...args]) => {
    switch (name.toUpperCase()) {
      case 'GET': {
        const value = data.get(args[0]);
        return value === undefined ? `$-1${CRLF}` : `$${Buffer.byteLength(value)}${CRLF}${value}${CRLF}`;
      }
      case 'PUBLISH':
        published.push({ channel: args[0], message: args[1] });
        return `:1${CRLF}`;
      case 'SET':
        data.set(args[0], args[1]);
        return `+OK${CRLF}`;
      case 'EXPIRE':
        return `:${data.has(args[0]) ? 1 : 0}${CRLF}`;
      case 'DEL':
        return `:${args.filter((key) => data.delete(key)).length}${CRLF}`;
      default:
        return `+OK${CRLF}`;
    }
  };

  let closing = false;

  const server = net.createServer((socket) => {
    if (closing) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    let buffer = Buffer.alloc(0);

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      let parsed = parseCommand(buffer);
      while (parsed) {
        buffer = buffer.subarray(parsed.length);
        if (stalled) {
          held.push({ socket, args: parsed.args });
        } else {
          socket.write(execute(parsed.args));
        }
        parsed = parseCommand(buffer);
      }
    });
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: server.address().port,
    published,
    stall() {
      stalled = true;
    },
    resume() {
      stalled = false;
      const pending = held;
      held = [];
      for (const { socket, args } of pending) {
        const reply = execute(args);
        if (!socket.destroyed) {
          socket.write(reply);
        }
      }
    },
    /** Commands held while stalled on connections the client still keeps open. */
    heldOnOpenConnections() {
      return held.filter(({ socket }) => !socket.destroyed).length;
    },
    /**
     * Destroys every connection and stops listening. Resolves once the server
     * has closed, or after a bounded wait if a connection still lingers; the
     * server is unref'd either way, so it cannot keep the process alive.
     */
    async close() {
      closing = true;
      stalled = false;
      held = [];
      for (const socket of sockets) {
        socket.destroy();
      }
      const closed = new Promise((resolve) => {
        server.close(() => resolve());
      });
      await Promise.race([closed, unrefDelay(CLEANUP_WAIT_MS)]);
      server.unref();
    }
  };
}

/**
 * Creates a node-redis client for a test against the fake server, with a
 * cleanup that cannot leave the client working after the test, whatever state
 * a failing test left it in (for example between a connection reset's
 * disconnect and its reconnect).
 *
 * Until `dispose()`, the client behaves as node-redis's default does (same
 * reconnect delays). `dispose()` then:
 * - stops reconnecting: the reconnect strategy gives up and `connect()`
 *   rejects, so a reset still in progress cannot open a new connection;
 * - unrefs the client's socket, and any socket it opens later;
 * - disconnects, which destroys the open socket; when the client is already
 *   closed `disconnect()` throws, and the error is ignored.
 * The fake server's `close()` destroys the server side of any connection left.
 * @param {typeof import('redis').createClient} createClient
 * @param {object} clientOptions Options the code under test passes.
 * @returns {{ client: import('redis').RedisClientType, dispose: () => Promise<void> }}
 */
export function createDisposableRedisClient(createClient, clientOptions) {
  let disposed = false;
  const client = createClient({
    ...clientOptions,
    socket: {
      ...clientOptions.socket,
      reconnectStrategy: (retries) => (disposed ? false : Math.min(retries * 50, 500))
    }
  });
  // Kept before the test wraps them, so cleanup is not counted as the code's.
  const connect = client.connect.bind(client);
  const disconnect = client.disconnect.bind(client);
  client.connect = () => (disposed ? Promise.reject(new Error('Test Redis client disposed')) : connect());

  return {
    client,
    async dispose() {
      disposed = true;
      client.unref();
      await Promise.race([
        disconnect().catch(() => {}),
        unrefDelay(CLEANUP_WAIT_MS)
      ]);
    }
  };
}
