import assert from 'node:assert/strict';
import test from 'node:test';
import { AxiosError, AxiosHeaders } from 'axios';
import { createRealtimeConnectionMonitor } from '@ethicapp/shared/realtime/realtimeConnectionMonitor.js';
import { classifyApiError } from '../../api/apiErrors.js';

// The shared monitor (frontend-shared/realtime/, whose own tests cover its
// states) with this app's Axios classifier, as useActivityRealtimeSync wires
// them.

function httpError(status, data, headers = {}) {
  const response = { status, data, headers: new AxiosHeaders(headers), config: {} };
  return new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_RESPONSE', {}, {}, response);
}

function monitorFailingWith(error) {
  const issues = [];
  const monitor = createRealtimeConnectionMonitor({
    checkSession: async () => {
      throw error;
    },
    classifyError: classifyApiError,
    onIssue: (issue) => issues.push(issue),
    onRecovered: () => {}
  });
  return { monitor, issues };
}

test('an expired session found by the student session check reports nothing', async () => {
  const { monitor, issues } = monitorFailingWith(httpError(401, { status: 'expired' }));

  await monitor.handleConnectError();

  assert.deepEqual(issues, []);
});

test('an outage found by the student session check carries its request id', async () => {
  const { monitor, issues } = monitorFailingWith(
    httpError(502, { status: 'unavailable' }, { 'x-request-id': 'req-9' })
  );

  await monitor.handleConnectError();

  assert.deepEqual(issues, [{ kind: 'unavailable', requestId: 'req-9' }]);
});
