// The typed error of the teacher app's API client (#1510, epic #1501).
//
// Every failed call rejects with an ApiError whose `kind` is one of the
// shared API_ERROR_KINDS. The kinds follow the AngularJS app's session expiry
// interceptor (ethicapp/frontend/assets/js/services/session-expiry.service.js)
// and the NGINX edge: a 401 from anywhere, or an HTML page delivered to an API
// call, means the session expired; 403 is a refusal; 502, 503 and 504, or the
// edge's {"status":"unavailable"}, are an outage. Any other answer is the
// application's own, and keeps its JSON body and its `code` (for example
// PHASE_CHANGED from POST /activities/:id/phases/next).
import { API_ERROR_KINDS } from '@ethicapp/shared/api/apiErrorKinds.js';

export { API_ERROR_KINDS };

const GATEWAY_STATUSES = new Set([502, 503, 504]);

export class ApiError extends Error {
  /**
   * @param {object} details
   * @param {string} details.kind - One of API_ERROR_KINDS.
   * @param {string} [details.message]
   * @param {number|null} [details.status] - The HTTP status, or null when no
   *     response arrived.
   * @param {string|null} [details.code] - The body's `code` field.
   * @param {unknown} [details.body] - The parsed body: JSON, text, or null.
   * @param {string|null} [details.requestId] - The edge's X-Request-Id.
   * @param {string} [details.method]
   * @param {string} [details.url]
   * @param {unknown} [details.cause]
   */
  constructor({
    kind,
    message,
    status = null,
    code = null,
    body = null,
    requestId = null,
    method = 'GET',
    url = '',
    cause
  }) {
    super(message ?? defaultMessage(kind, status), cause === undefined ? undefined : { cause });
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.body = body;
    this.requestId = requestId;
    this.method = method;
    this.url = url;
  }
}

function defaultMessage(kind, status) {
  return status === null ? `API call failed: ${kind}` : `API call failed with status ${status}`;
}

export function isApiError(error) {
  return error instanceof ApiError;
}

/**
 * The kind of a response the client did not accept.
 * @param {object} response
 * @param {number} response.status
 * @param {unknown} response.body - The parsed body.
 * @param {boolean} response.isHtml - Whether the body is an HTML page.
 */
export function classifyResponse({ status, body, isHtml }) {
  if (status === 401 || (status >= 200 && status < 300 && isHtml)) {
    return API_ERROR_KINDS.EXPIRED;
  }

  if (status === 403) {
    return API_ERROR_KINDS.FORBIDDEN;
  }

  if (GATEWAY_STATUSES.has(status) || body?.status === 'unavailable') {
    return API_ERROR_KINDS.UNAVAILABLE;
  }

  return API_ERROR_KINDS.APPLICATION;
}

/** The body's `code` field, when it is a non-empty string. */
export function readErrorCode(body) {
  const code = body?.code;
  return typeof code === 'string' && code ? code : null;
}

/**
 * The application's message in a JSON error body: the backend answers with
 * `error` or `message`.
 */
export function readErrorMessage(body) {
  const message = [body?.error, body?.message].find((value) => typeof value === 'string' && value);
  return message ?? null;
}

/**
 * `{ kind, requestId }` of any error, for the shared realtime connection
 * monitor and for callers that only need the kind. An error that is not an
 * ApiError (a programming error, a cancelled call) is the application's.
 */
export function classifyApiError(error) {
  if (isApiError(error)) {
    return { kind: error.kind, requestId: error.requestId };
  }

  return { kind: API_ERROR_KINDS.APPLICATION, requestId: null };
}
