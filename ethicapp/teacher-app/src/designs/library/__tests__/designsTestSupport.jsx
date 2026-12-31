// Test support of the designs library, the create page and the share switch
// (#1553): a fake API client answering by route, the API modules over it,
// listed designs as GET /designs returns them, and a render inside a memory
// router with a translator that shows each key with its parameters.
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { API_ERROR_KINDS, ApiError } from '../../../api/apiError.js';
import { createActivitiesApi } from '../../api/activitiesApi.js';
import { createCasesApi } from '../../../cases/api/casesApi.js';
import { createDesignsApi } from '../../api/designsApi.js';
import { createTagsApi } from '../../api/tagsApi.js';
import LocationProbe from './LocationProbe.jsx';

/** A coded refusal, as the API client rejects with it. */
export function refusal(status, code) {
  return new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status, code, body: { status: 'err', code } });
}

/**
 * An API client whose answers come from `handlers`, by "METHOD /path": each
 * handler receives `{ body, query }` and returns the body or throws. Calls
 * are recorded as `{ method, path, body, query }`.
 */
export function createFakeClient(handlers = {}) {
  const calls = [];
  const request = (method) => async (url, ...args) => {
    const [body, options] = method === 'GET' || method === 'DELETE' ? [undefined, args[0]] : args;
    const query = options?.query;
    calls.push({ method, path: url, body, query });
    const handler = handlers[`${method} ${url}`];
    if (!handler) {
      throw new Error(`No fake answer for ${method} ${url}`);
    }
    return handler({ body, query });
  };
  return {
    handlers,
    calls,
    callsTo: (method, path) => calls.filter((call) => call.method === method && call.path === path),
    client: {
      get: request('GET'),
      post: request('POST'),
      patch: request('PATCH'),
      put: request('PUT'),
      delete: request('DELETE')
    }
  };
}

/** The pages' `services` over a fake client. */
export function servicesOver(client) {
  return {
    designsApi: createDesignsApi(client),
    activitiesApi: createActivitiesApi(client),
    casesApi: createCasesApi(client),
    tagsApi: createTagsApi(client)
  };
}

/** A design as GET /designs lists it: the teacher's, complete, private. */
export function listedDesign({ id, title = `Design ${id}`, phases = 2, ...row }) {
  return {
    design: {
      schemaVersion: 'ethicapp-design/v2',
      title,
      phases: Array.from({ length: phases }, (_, index) => ({ key: `p${index}`, items: [] }))
    },
    id,
    caseId: null,
    associatedCase: null,
    visibility: 'private',
    public: false,
    archived: false,
    inUse: false,
    complete: true,
    available: true,
    userOwned: true,
    licenseCode: 'CC-BY-4.0',
    createdAt: `2026-12-${String(10 + (id % 18)).padStart(2, '0')}T10:00:00Z`,
    tags: [],
    ...row
  };
}

/** The ok answer of an endpoint that answers `{ status, result }`. */
export function ok(result) {
  return { status: 'ok', result };
}

// Keys show as they are; with parameters, as `key[value, ...]`.
export function testTranslate(key, params) {
  const values = params ? Object.values(params) : [];
  return values.length > 0 ? `${key}[${values.join(',')}]` : key;
}

/**
 * Renders `element` at `path` in a memory router, under the route
 * `routePath`, with the test translator. `screen.getByTestId('location')`
 * holds the router's path and query.
 */
export function renderAt(element, { path = '/designs', routePath = '/designs', locale = 'es_CL', wrap } = {}) {
  const tree = (
    <I18nContext.Provider value={{ locale, t: testTranslate }}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={routePath} element={<>{element}<LocationProbe /></>} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </I18nContext.Provider>
  );
  return render(wrap ? wrap(tree) : tree);
}
