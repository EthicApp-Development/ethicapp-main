// Test support of the takeout sections (#1582): a fake API client answering
// by route, the sections' APIs over it, the client's errors, and a render
// inside a memory router with a translator that shows each key with its
// parameters, or with the real catalogs.
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { API_ERROR_KINDS, ApiError } from '../../../api/apiError.js';
import { createCasesApi } from '../../../designs/api/casesApi.js';
import { createDesignsApi } from '../../../designs/api/designsApi.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { createTakeoutApi } from '../takeoutApi.js';

/** A refusal with a JSON body, as the API client rejects with it. */
export function refusal(status, body = {}) {
  const kind = status === 403 ? API_ERROR_KINDS.FORBIDDEN : API_ERROR_KINDS.APPLICATION;
  return new ApiError({ kind, status, code: body.code ?? null, body });
}

export function expiredError() {
  return new ApiError({ kind: API_ERROR_KINDS.EXPIRED, status: 401, body: { status: 'unauthenticated' } });
}

export function networkError() {
  return new ApiError({ kind: API_ERROR_KINDS.NETWORK, method: 'POST', url: '/takeout/imports' });
}

/**
 * A handler that answers `values` in turn and repeats the last one: an Error
 * is thrown, a function is called with the call's `{ body, options }`.
 */
export function answers(...values) {
  let index = 0;
  return (call) => {
    const value = values[Math.min(index, values.length - 1)];
    index += 1;
    if (value instanceof Error) {
      throw value;
    }
    return typeof value === 'function' ? value(call) : value;
  };
}

/** A promise the test settles itself. */
export function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

/**
 * An API client whose answers come from `handlers`, by "METHOD /path" with
 * the query, "GET /cases?scope=archived"; `upload` answers "UPLOAD /path".
 * Calls are recorded as `{ method, path, body, options }`.
 */
export function createFakeClient(handlers = {}) {
  const calls = [];
  const answer = async (method, url, body, options) => {
    const query = options?.query ? `?${new URLSearchParams(options.query)}` : '';
    const path = `${url}${query}`;
    calls.push({ method, path, body, options });
    const handler = handlers[`${method} ${path}`];
    if (!handler) {
      throw new Error(`No fake answer for ${method} ${path}`);
    }
    return handler({ body, options });
  };
  return {
    calls,
    callsTo: (method, path) => calls.filter((call) => call.method === method && call.path === path),
    client: {
      get: (url, options) => answer('GET', url, undefined, options),
      post: (url, body, options) => answer('POST', url, body, options),
      upload: (url, body, options) => answer('UPLOAD', url, body, options)
    }
  };
}

/** The import section's services over a fake client. */
export function servicesOver(client) {
  return {
    takeoutApi: createTakeoutApi(client),
    casesApi: createCasesApi(client),
    designsApi: createDesignsApi(client)
  };
}

// Keys show as they are; with parameters, as `key[value, ...]`.
export function testTranslate(key, params) {
  const values = params ? Object.values(params) : [];
  return values.length > 0 ? `${key}[${values.join(',')}]` : key;
}

/**
 * Renders `element` in a memory router. With `catalogs: true`, the real
 * catalogs of `locale` translate; otherwise keys show as they are.
 */
export function renderSection(element, { locale = 'es_CL', catalogs = false } = {}) {
  const t = catalogs ? createCatalogTranslator(TEACHER_CATALOGS, locale, 'en_US') : testTranslate;
  return render(
    <I18nContext.Provider value={{ locale, t }}>
      <MemoryRouter initialEntries={['/dev/takeout']}>{element}</MemoryRouter>
    </I18nContext.Provider>
  );
}
