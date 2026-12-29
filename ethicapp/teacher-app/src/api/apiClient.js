// The teacher app's API client (#1510, epic #1501), on fetch.
//
// It calls the ethicapp backend on the same origin, as the AngularJS app's
// $http does: the session cookie goes with every call (`credentials:
// 'same-origin'`), with $http's default Accept header and, for a JSON body,
// its Content-Type. The backend needs no other header: there is no CSRF token
// and $http sends no X-Requested-With. The NGINX edge tells an API call from
// a page navigation by Sec-Fetch-Mode, which the browser sets for fetch.
//
// A successful call resolves to the parsed body: JSON, text, or null for an
// empty answer. A failed one rejects with an ApiError (apiError.js). An
// expired session also calls `onExpired` once per failed call, except for
// the auth endpoints, which answer their own 401s, as in the AngularJS app's
// session expiry interceptor.
import {
  API_ERROR_KINDS,
  ApiError,
  classifyResponse,
  readErrorCode,
  readErrorMessage
} from './apiError.js';

// $http's default Accept header for every method.
export const ACCEPT_HEADER = 'application/json, text/plain, */*';
export const JSON_CONTENT_TYPE = 'application/json;charset=utf-8';

// Auth calls handle their own 401s; reacting to them would loop back into the
// sign-in flow.
const AUTH_PATH_PATTERN = /^\/(?:api\/)?auth(?:\/|$)/;

function requestPath(url) {
  try {
    return new URL(String(url ?? ''), 'http://localhost/').pathname;
  } catch {
    return '';
  }
}

export function isAuthEndpoint(url) {
  return AUTH_PATH_PATTERN.test(requestPath(url));
}

function isHtml(contentType) {
  return /\btext\/html\b/i.test(contentType);
}

function isJson(contentType) {
  return /\bjson\b/i.test(contentType);
}

// Bodies fetch sends as they are: the browser sets their Content-Type, as
// $http does for FormData when the caller unsets it.
function isRawBody(body) {
  return typeof body === 'string' ||
    body instanceof FormData ||
    body instanceof Blob ||
    body instanceof URLSearchParams ||
    body instanceof ArrayBuffer;
}

function withQuery(url, query) {
  if (!query) {
    return url;
  }

  const params = new URLSearchParams();
  Object.entries(query).forEach(([name, value]) => {
    if (value !== undefined && value !== null) {
      params.append(name, String(value));
    }
  });
  const search = params.toString();

  if (!search) {
    return url;
  }

  return `${url}${url.includes('?') ? '&' : '?'}${search}`;
}

async function readBody(response, contentType) {
  const text = await response.text();

  if (!text) {
    return null;
  }

  if (isJson(contentType)) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  return text;
}

/**
 * @param {object} [options]
 * @param {typeof fetch} [options.fetch] - For tests; the page's fetch otherwise.
 * @param {(details: { requestId: string|null, error: ApiError }) => void} [options.onExpired]
 */
export function createApiClient({
  fetch: fetchImpl = (...args) => globalThis.fetch(...args),
  onExpired = () => {}
} = {}) {
  /**
   * @param {string} method
   * @param {string} url - A path on the same origin, such as `/users/profile`.
   * @param {object} [options]
   * @param {unknown} [options.body] - A plain value is sent as JSON; a string,
   *     FormData, Blob, URLSearchParams or ArrayBuffer as it is.
   * @param {Record<string, unknown>} [options.query] - Added to the URL;
   *     null and undefined values are left out.
   * @param {Record<string, string>} [options.headers]
   * @param {AbortSignal} [options.signal] - An aborted call rejects with the
   *     AbortError, not an ApiError, and never counts as an expired session.
   */
  async function request(method, url, { body, query, headers = {}, signal } = {}) {
    const fullUrl = withQuery(url, query);
    const requestHeaders = { Accept: ACCEPT_HEADER };
    let requestBody;

    if (body !== undefined && body !== null) {
      if (isRawBody(body)) {
        requestBody = body;
      } else {
        requestBody = JSON.stringify(body);
        requestHeaders['Content-Type'] = JSON_CONTENT_TYPE;
      }
    }

    Object.assign(requestHeaders, headers);

    let response;

    try {
      response = await fetchImpl(fullUrl, {
        method,
        headers: requestHeaders,
        body: requestBody,
        credentials: 'same-origin',
        signal
      });
    } catch (error) {
      if (error?.name === 'AbortError') {
        throw error;
      }

      throw new ApiError({ kind: API_ERROR_KINDS.NETWORK, method, url: fullUrl, cause: error });
    }

    const contentType = response.headers.get('content-type') ?? '';
    const responseBody = await readBody(response, contentType);
    const html = isHtml(contentType);
    const authEndpoint = isAuthEndpoint(fullUrl);

    // An API call receives a page only when the session was redirected away
    // to sign-in; an auth endpoint's answer is left to its caller.
    if (response.ok && (!html || authEndpoint)) {
      return responseBody;
    }

    const kind = classifyResponse({ status: response.status, body: responseBody, isHtml: html });
    const error = new ApiError({
      kind,
      message: kind === API_ERROR_KINDS.APPLICATION ? readErrorMessage(responseBody) ?? undefined : undefined,
      status: response.status,
      code: readErrorCode(responseBody),
      body: responseBody,
      requestId: response.headers.get('x-request-id') || null,
      method,
      url: fullUrl
    });

    if (kind === API_ERROR_KINDS.EXPIRED && !authEndpoint) {
      onExpired({ requestId: error.requestId, error });
    }

    throw error;
  }

  return {
    request,
    get: (url, options) => request('GET', url, options),
    delete: (url, options) => request('DELETE', url, options),
    post: (url, body, options) => request('POST', url, { ...options, body }),
    put: (url, body, options) => request('PUT', url, { ...options, body }),
    patch: (url, body, options) => request('PATCH', url, { ...options, body })
  };
}
