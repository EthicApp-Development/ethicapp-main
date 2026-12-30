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
//
// `upload` sends a body on XMLHttpRequest instead, because fetch reports no
// upload progress (the takeout import, #1582). It answers as the other calls
// do: the same headers, results, ApiErrors and expiry.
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

function parseBody(text, contentType) {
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

// The headers and the body of a call: a plain value goes as JSON, a raw body
// as it is.
function requestParts(body, headers) {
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
  return { requestHeaders, requestBody };
}

function abortError(signal) {
  return signal?.reason ?? new DOMException('The call was aborted.', 'AbortError');
}

/**
 * @param {object} [options]
 * @param {typeof fetch} [options.fetch] - For tests; the page's fetch otherwise.
 * @param {(details: { requestId: string|null, error: ApiError }) => void} [options.onExpired]
 * @param {() => XMLHttpRequest} [options.createXhr] - For tests; a new
 *     XMLHttpRequest otherwise.
 */
export function createApiClient({
  fetch: fetchImpl = (...args) => globalThis.fetch(...args),
  onExpired = () => {},
  createXhr = () => new XMLHttpRequest()
} = {}) {
  // The answer of a call that got one: the parsed body, or an ApiError.
  function settle({ method, url, status, ok, contentType, text, requestId }) {
    const responseBody = parseBody(text, contentType);
    const html = isHtml(contentType);
    const authEndpoint = isAuthEndpoint(url);

    // An API call receives a page only when the session was redirected away
    // to sign-in; an auth endpoint's answer is left to its caller.
    if (ok && (!html || authEndpoint)) {
      return responseBody;
    }

    const kind = classifyResponse({ status, body: responseBody, isHtml: html });
    const error = new ApiError({
      kind,
      message: kind === API_ERROR_KINDS.APPLICATION ? readErrorMessage(responseBody) ?? undefined : undefined,
      status,
      code: readErrorCode(responseBody),
      body: responseBody,
      requestId: requestId || null,
      method,
      url
    });

    if (kind === API_ERROR_KINDS.EXPIRED && !authEndpoint) {
      onExpired({ requestId: error.requestId, error });
    }

    throw error;
  }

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
    const { requestHeaders, requestBody } = requestParts(body, headers);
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

    return settle({
      method,
      url: fullUrl,
      status: response.status,
      ok: response.ok,
      contentType: response.headers.get('content-type') ?? '',
      text: await response.text(),
      requestId: response.headers.get('x-request-id')
    });
  }

  /**
   * A POST that reports the upload's progress, for a large FormData body.
   * Same options as `request`, plus `onProgress`, which receives the
   * upload's progress events (`loaded`, `total`, `lengthComputable`).
   * @param {string} url
   * @param {unknown} body
   * @param {object} [options]
   * @param {(event: ProgressEvent) => void} [options.onProgress]
   */
  function upload(url, body, { query, headers = {}, signal, onProgress } = {}) {
    const method = 'POST';
    const fullUrl = withQuery(url, query);
    const { requestHeaders, requestBody } = requestParts(body, headers);

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError(signal));
        return;
      }

      const xhr = createXhr();
      const onAbort = () => xhr.abort();
      const finish = (callback) => {
        signal?.removeEventListener('abort', onAbort);
        callback();
      };
      const networkError = () => finish(() => reject(
        new ApiError({ kind: API_ERROR_KINDS.NETWORK, method, url: fullUrl })
      ));

      xhr.open(method, fullUrl);
      Object.entries(requestHeaders).forEach(([name, value]) => xhr.setRequestHeader(name, value));

      if (onProgress) {
        xhr.upload.addEventListener('progress', onProgress);
      }

      xhr.addEventListener('load', () => finish(() => {
        try {
          resolve(settle({
            method,
            url: fullUrl,
            status: xhr.status,
            ok: xhr.status >= 200 && xhr.status < 300,
            contentType: xhr.getResponseHeader('content-type') ?? '',
            text: xhr.responseText,
            requestId: xhr.getResponseHeader('x-request-id')
          }));
        } catch (error) {
          reject(error);
        }
      }));
      xhr.addEventListener('error', networkError);
      xhr.addEventListener('timeout', networkError);
      xhr.addEventListener('abort', () => finish(() => reject(abortError(signal))));
      signal?.addEventListener('abort', onAbort);

      xhr.send(requestBody ?? null);
    });
  }

  return {
    request,
    upload,
    get: (url, options) => request('GET', url, options),
    delete: (url, options) => request('DELETE', url, options),
    post: (url, body, options) => request('POST', url, { ...options, body }),
    put: (url, body, options) => request('PUT', url, { ...options, body }),
    patch: (url, body, options) => request('PATCH', url, { ...options, body })
  };
}
