// One HTTP server per test file for the supertest-based tests (#1456).
//
// `supertest(app)` listens on a new server for every request, on port 0 of
// the default host (`::`), and connects to 127.0.0.1. On macOS a server on
// `[::]:P` can get the port number of another process's server on
// `127.0.0.1:P`, and the connection then reaches that other server: with
// the test files running in parallel, and other suites beside them, a
// request now and then got another app's 404. supertest also opens its
// server before sending and closes it only once the answer arrives, waiting
// for every connection to end, so a request that threw before it was sent,
// or never got an answer, kept its file's process alive.
//
// A file starts one server here, listening on 127.0.0.1 (where no other
// server can hold the same port), sends its requests through
// `requestTo(server)` or `agentTo(server)` and closes it with
// `closeTestServer` in an `after` hook, which also runs when a test fails or
// times out. Its requests share one keep-alive connection pool.

import http from 'node:http';
import { setTimeout } from 'node:timers';
import supertest from 'supertest';

// How long closeTestServer waits for the server to report it has closed.
const CLOSE_WAIT_MS = 1000;
const KEEP_ALIVE_TIMEOUT_MS = 120000;

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

// Starts a server on a free port of 127.0.0.1 that hands each request to
// `server.app`: `app` at first, and whichever app a test assigns later (the
// files that build an app per test).
export async function startTestServer(app = null) {
  const server = http.createServer((req, res) => server.app(req, res));
  server.app = app;
  // Longer than any pause between a test's requests on a loaded host, so the
  // server never closes an idle connection just as the client reuses it;
  // closeTestServer closes them all.
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.httpAgent = new http.Agent({ keepAlive: true });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}

// A superagent plugin that sends a request through the server's keep-alive
// pool; superagent otherwise opens a new connection for each request.
function throughPool(server) {
  return (request) => request.agent(server.httpAgent);
}

// `supertest(server)`, with each request sent through the server's pool:
// `requestTo(server).post('/login')`.
export function requestTo(server) {
  const client = supertest(server);
  return Object.fromEntries(METHODS.map((method) => [
    method,
    (path) => client[method](path).use(throughPool(server))
  ]));
}

// `supertest.agent(server)` (a browser that keeps its cookies), with each
// request sent through the server's pool.
export function agentTo(server) {
  return supertest.agent(server).use(throughPool(server));
}

// Closes the server whatever state its connections are in: it destroys them
// (a request still in flight fails on the client instead of holding the
// file open), stops listening and resolves once the server has closed, or
// after CLOSE_WAIT_MS at the latest.
export function closeTestServer(server) {
  server.httpAgent.destroy();
  server.closeAllConnections();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, CLOSE_WAIT_MS);
    timer.unref();
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
    server.unref();
  });
}
