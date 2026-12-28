import assert from 'node:assert/strict';
import test from 'node:test';
import { API_ERROR_KINDS } from '../../api/apiErrorKinds.js';
import { createRealtimeConnectionMonitor } from '../realtimeConnectionMonitor.js';

// Each app classifies its own HTTP errors; these tests throw errors that
// already carry their classification.
function classifiedError(kind, requestId) {
  return Object.assign(new Error(`Session check failed: ${kind}`), { kind, requestId });
}

const classifyError = (error) => ({ kind: error.kind, requestId: error.requestId });

function createMonitor(checkSession) {
  const events = [];
  let checks = 0;
  const monitor = createRealtimeConnectionMonitor({
    checkSession: async () => {
      checks += 1;
      return checkSession();
    },
    classifyError,
    onIssue: (issue) => events.push(['issue', issue]),
    onRecovered: () => events.push(['recovered'])
  });
  return { monitor, events, checks: () => checks };
}

test('a failure with a valid session is reported once until the socket connects again', async () => {
  const { monitor, events, checks } = createMonitor(() => ({ status: 200 }));

  await monitor.handleConnectError();
  await monitor.handleConnectError();
  monitor.handleConnect();

  assert.equal(checks(), 1);
  assert.deepEqual(events, [['issue', { kind: 'unavailable', requestId: null }], ['recovered']]);
});

test('an expired session reports nothing, because the API error handling handles it', async () => {
  const { monitor, events } = createMonitor(() => {
    throw classifiedError(API_ERROR_KINDS.EXPIRED, null);
  });

  await monitor.handleConnectError();

  assert.deepEqual(events, []);
});

test('an outage found by the session check carries its request id', async () => {
  const { monitor, events } = createMonitor(() => {
    throw classifiedError(API_ERROR_KINDS.UNAVAILABLE, 'req-9');
  });

  await monitor.handleConnectError();

  assert.deepEqual(events, [['issue', { kind: 'unavailable', requestId: 'req-9' }]]);
});

test('a classification without a request id reports null', async () => {
  const issues = [];
  const monitor = createRealtimeConnectionMonitor({
    checkSession: async () => {
      throw new Error('offline');
    },
    classifyError: () => ({ kind: API_ERROR_KINDS.NETWORK }),
    onIssue: (issue) => issues.push(issue),
    onRecovered: () => {}
  });

  await monitor.handleConnectError();

  assert.deepEqual(issues, [{ kind: 'network', requestId: null }]);
});

test('concurrent failures share one session check', async () => {
  let release;
  const { monitor, events, checks } = createMonitor(() => new Promise((resolve) => {
    release = resolve;
  }));

  const first = monitor.handleConnectError();
  const second = monitor.handleConnectError();
  release({ status: 200 });
  await Promise.all([first, second]);

  assert.equal(checks(), 1);
  assert.equal(events.length, 1);
});

test('a reconnection during the session check discards the stale issue', async () => {
  let release;
  const { monitor, events } = createMonitor(() => new Promise((resolve) => {
    release = resolve;
  }));

  const pending = monitor.handleConnectError();
  monitor.handleConnect();
  release({ status: 200 });
  await pending;

  assert.deepEqual(events, []);
});

test('a later disconnection is checked again after recovery', async () => {
  const { monitor, events, checks } = createMonitor(() => ({ status: 200 }));

  await monitor.handleConnectError();
  monitor.handleConnect();
  await monitor.handleConnectError();

  assert.equal(checks(), 2);
  assert.deepEqual(events.map(([name]) => name), ['issue', 'recovered', 'issue']);
});
