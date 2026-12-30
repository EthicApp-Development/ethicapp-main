// Fakes, fixtures and rendering for the launch wizard's component tests
// (#1581): the APIs the wizard reads as objects of spies, designs as GET
// /designs lists them, and the wizard in Spanish inside a router.
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router';
import { vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { ApiError } from '../../../api/apiError.js';
import { browserLocation } from '../../../designs/designLinks.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { LaunchWizard } from '../LaunchWizardPage.jsx';
import { ARCHIVED, EARLIER_ACTIVITIES, OLDER, READY, WITH_ERRORS } from './launchFixtures.js';

export const SPANISH = Object.freeze({
  locale: 'es_CL',
  t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US')
});

export const t = SPANISH.t;

/** A refusal of the API client. */
export function refusal(status, code = null) {
  return new ApiError({ kind: 'application', status, code, body: { status: 'error', code } });
}

/**
 * The APIs the wizard reads. `designs` answers GET /designs, `activities`
 * GET /activities, `aiServices` GET /designs/:id/ai-services; the services
 * listing names the mock service "Revisor".
 */
export function fakeApis({
  designs = [READY, OLDER, WITH_ERRORS, ARCHIVED],
  activities = EARLIER_ACTIVITIES,
  aiServices = [],
  valid = true
} = {}) {
  return {
    designsApi: {
      list: vi.fn(async () => designs),
      isValid: vi.fn(async () => valid),
      aiServices: vi.fn(async () => aiServices)
    },
    activitiesApi: {
      list: vi.fn(async () => activities),
      launch: vi.fn(async () => ({ sessionId: 77, activity: { id: 5 } }))
    },
    externalServicesApi: {
      catalog: vi.fn(async () => [{
        id: 'mock-ai-response-review',
        ui: { translations: { es_CL: { label: 'Revisor' }, en_US: { label: 'Reviewer' } } }
      }]),
      registeredIds: vi.fn(async () => ['mock-ai-response-review'])
    }
  };
}

/**
 * Renders the wizard at `path` (`/activities/new`, `/activities/new/7`, with
 * a query), in Spanish, with `apis`, beside stand-ins for the dashboard, the
 * designs library and the create page. The router's path and query are in
 * the `location` test id; full navigations go to `assignLocation`.
 */
export function renderWizard({ path = '/activities/new', apis = fakeApis(), initialEntries = null } = {}) {
  const assignLocation = vi.spyOn(browserLocation, 'assign').mockImplementation(() => {});
  // The wizard of the route, as LaunchWizardPage draws it, with `apis`.
  const WizardRoute = () => {
    const { designId } = useParams();
    return <LaunchWizard key={designId ?? 'new'} designParam={designId} apis={apis} />;
  };
  const LocationProbe = () => {
    const location = useLocation();
    return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
  };
  const view = render(
    <I18nContext.Provider value={SPANISH}>
      <MemoryRouter initialEntries={initialEntries ?? [path]}>
        <Routes>
          <Route path="activities/new" element={<WizardRoute />} />
          <Route path="activities/new/:designId" element={<WizardRoute />} />
          <Route path="activities/:id" element={<p>Dashboard</p>} />
          <Route path="designs" element={<p>Biblioteca</p>} />
          <Route path="designs/new" element={<p>Nuevo diseño</p>} />
          <Route path="previous" element={<p>Página anterior</p>} />
        </Routes>
        <LocationProbe />
      </MemoryRouter>
    </I18nContext.Provider>
  );
  return { ...view, apis, assignLocation };
}
