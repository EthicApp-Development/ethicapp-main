import { API_ERROR_KINDS } from '../api/apiErrorKinds.js';

/**
 * Turns Socket.IO connection failures into a realtime status for one view.
 *
 * A handshake refused at the edge reaches the client as a generic transport
 * error without its HTTP status, so the first failure of each disconnection
 * checks the session over HTTP instead. That request goes through the app's
 * API error handling: an expired session starts the expiry flow there, and
 * any other outcome is reported as a realtime issue until the socket
 * connects.
 *
 * The monitor knows no HTTP client: `classifyError` maps a rejection of
 * `checkSession` to one of `API_ERROR_KINDS` (api/apiErrorKinds.js) and its
 * request id, the student app with its Axios classifier and the teacher app
 * with its fetch client's.
 * @param {object} options
 * @param {() => Promise<unknown>} options.checkSession
 * @param {(error: unknown) => { kind: string, requestId?: string|null }} options.classifyError
 * @param {(issue: { kind: string, requestId: string|null }) => void} options.onIssue
 * @param {() => void} options.onRecovered
 */
export function createRealtimeConnectionMonitor({ checkSession, classifyError, onIssue, onRecovered }) {
  let connectionCount = 0;
  let checking = false;
  let reported = false;

  return {
    async handleConnectError() {
      if (checking || reported) {
        return;
      }

      checking = true;
      const startedAt = connectionCount;
      let issue;

      try {
        await checkSession();
        issue = { kind: API_ERROR_KINDS.UNAVAILABLE, requestId: null };
      } catch (error) {
        const { kind, requestId = null } = classifyError(error);
        issue = { kind, requestId };
      } finally {
        checking = false;
      }

      // Reconnected while checking, or the session expired: nothing to show.
      if (connectionCount !== startedAt || issue.kind === API_ERROR_KINDS.EXPIRED) {
        return;
      }

      reported = true;
      onIssue(issue);
    },
    handleConnect() {
      connectionCount += 1;

      if (reported) {
        reported = false;
        onRecovered();
      }
    }
  };
}
