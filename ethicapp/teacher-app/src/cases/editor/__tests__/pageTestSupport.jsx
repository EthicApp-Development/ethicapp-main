// The harness of the create and edit pages' tests (#1608): the pages inside
// a data router (CaseLeaveGuard's useBlocker needs one), with the routes
// they lead to, over a fake API client whose store of cases the saves
// change.
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { vi } from 'vitest';
import { createDesignsApi } from '../../../designs/api/designsApi.js';
import LocationProbe from '../../../designs/library/__tests__/LocationProbe.jsx';
import { createFakeClient, ok, testTranslate } from '../../../designs/library/__tests__/designsTestSupport.jsx';
import { createCasesApi } from '../../api/casesApi.js';
import EditCasePage from '../EditCasePage.jsx';
import NewCasePage from '../NewCasePage.jsx';
import { ANALYSIS_SERVICES, LANGUAGES, LICENSES, PROFILE } from './editorFixtures.js';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

// A multipart body as an object, a File kept as its name.
export function formFields(formData) {
  return Object.fromEntries([...formData.entries()]
    .map(([name, value]) => [name, value instanceof File ? value.name : value]));
}

/**
 * The pages at `path` over a fake client. `cases` are GET /cases/:id's
 * answers, by id; PATCH /cases/:id and PATCH /cases/:id/sharing change
 * them, POST /cases adds one (id 100), POST /cases/:id/duplicate copies one
 * (id 101). `handlers` replace answers. `analysisServices` are the
 * case-scoped services offered on creation.
 */
export function renderCasePage({
  path,
  cases = [],
  handlers = {},
  analysisServices = ANALYSIS_SERVICES,
  profile = PROFILE,
  pollIntervalMs = 50
}) {
  const store = new Map(cases.map((caseItem) => [caseItem.id, clone(caseItem)]));
  const routes = {
    'GET /licenses': () => ok(LICENSES),
    'GET /languages': () => ok(LANGUAGES),
    'GET /cases/videos/support': () => ({ enabled: true }),
    'GET /cases/documents/support': () => ({ enabled: true }),
    'POST /cases': ({ body }) => {
      const fields = formFields(body);
      const created = { id: 100, title: fields.title, visibility: fields.visibility };
      store.set(100, created);
      return ok(created);
    }
  };
  // The routes of a case of the store.
  function addCase(id) {
    Object.assign(routes, {
      [`GET /cases/${id}`]: () => ok(clone(store.get(id))),
      [`PATCH /cases/${id}`]: ({ body }) => {
        const fields = formFields(body);
        const saved = { ...store.get(id), title: fields.title, visibility: fields.visibility };
        store.set(id, saved);
        return ok({ ...clone(saved), affectedDesignIds: [] });
      },
      [`PATCH /cases/${id}/sharing`]: ({ body }) => {
        store.set(id, { ...store.get(id), ...body });
        return ok({ id, ...body, affectedDesignIds: [] });
      },
      [`GET /cases/${id}/document-processing`]: () => ok({ caseId: id, documentProcessing: store.get(id).documentProcessing }),
      [`POST /cases/${id}/duplicate`]: () => {
        const copy = { ...clone(store.get(id)), id: 101, hasLaunchedDesignActivity: false };
        store.set(101, copy);
        addCase(101);
        return ok(copy);
      }
    }, handlers);
  }
  for (const id of store.keys()) {
    addCase(id);
  }
  Object.assign(routes, handlers);
  const fake = createFakeClient(routes);
  const services = {
    casesApi: createCasesApi(fake.client),
    languagesApi: createDesignsApi(fake.client),
    externalServicesApi: { catalog: vi.fn(async () => analysisServices) },
    tagsApi: { search: vi.fn(async () => []) },
    loadProfile: vi.fn(async () => profile)
  };
  const router = createMemoryRouter([
    { path: '/cases/new', element: <><NewCasePage services={services} /><LocationProbe /></> },
    { path: '/cases/:id/edit', element: <><EditCasePage services={services} pollIntervalMs={pollIntervalMs} /><LocationProbe /></> },
    { path: '*', element: <LocationProbe /> }
  ], { initialEntries: [path] });
  const view = render(
    <I18nContext.Provider value={{ locale: 'es_CL', t: testTranslate }}>
      <RouterProvider router={router} />
    </I18nContext.Provider>
  );
  return { ...view, fake, store, services, router };
}

/** The router's path and query. */
export const location = () => screen.getByTestId('location').textContent;

/** The editor bar's save, or the one at the end of the form. */
export const saveButtons = (name) => screen.getAllByRole('button', { name });

/** The notice at the bottom of the page. */
export const notice = () => screen.getAllByRole('status').find((region) => region.classList.contains('cases-notice-region'));

/** The messages about the designs that use the case. */
export const sharingRegion = () => screen.getAllByRole('status').find((region) => region.classList.contains('cases-sharing-region'));
