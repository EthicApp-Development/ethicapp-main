// Fakes and rendering for the design viewer's component tests (#1554): the
// designs area's APIs as objects of spies, and the page in Spanish inside a
// router.
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { createCatalogTranslator } from '@ethicapp/shared/i18n/translator.js';
import { ApiError } from '../../../api/apiError.js';
import { TEACHER_CATALOGS } from '../../../i18n/catalogs.js';
import { DesignViewer } from '../DesignViewerPage.jsx';
import { ownDesign } from './viewerFixtures.js';

export const SPANISH = Object.freeze({
  locale: 'es_CL',
  t: createCatalogTranslator(TEACHER_CATALOGS, 'es_CL', 'en_US')
});

/** A refusal of the API client, as the designs area's APIs reject. */
export function refusal(status, code) {
  return new ApiError({ kind: 'application', status, code, body: { status: 'error', code } });
}

/**
 * The APIs the viewer reads. `designs` answers GET /designs; the development
 * mock service is listed without a name or a descriptor.
 */
export function fakeApis({
  designs = [ownDesign()],
  activities = [],
  languages = [{ code: 'es', name: 'Spanish', native_name: 'Español' }],
  designCase = { id: 3, title: 'El informe', authorFirstname: 'Ana', authorLastname: 'Rojas', videos: [] },
  analysis = null,
  inventory = null
} = {}) {
  return {
    designsApi: {
      list: vi.fn(async () => designs),
      languages: vi.fn(async () => languages),
      designCase: vi.fn(async () => designCase),
      get: vi.fn(async (id) => ({ id, completenessErrors: [] })),
      setArchived: vi.fn(async (id, archived) => ({ id, archived }))
    },
    activitiesApi: { list: vi.fn(async () => activities) },
    analysesApi: {
      get: vi.fn(async () => analysis),
      generate: vi.fn(async () => ({ status: 'requested' }))
    },
    caseAnalysisApi: { get: vi.fn(async () => inventory) },
    externalServicesApi: {
      catalog: vi.fn(async () => [{ id: 'mock-ai-response-review', descriptor: null }]),
      instanceConfiguration: vi.fn(async () => ({ available: false }))
    }
  };
}

/** Renders the viewer of `designId`, in Spanish, with `apis`. */
export function renderViewer({ designId = 7, apis = fakeApis(), shareControl = null } = {}) {
  const assignLocation = vi.fn();
  const view = render(
    <I18nContext.Provider value={SPANISH}>
      <MemoryRouter initialEntries={[`/designs/${designId}`]}>
        <DesignViewer designId={designId} apis={apis} assignLocation={assignLocation} shareControl={shareControl} />
      </MemoryRouter>
    </I18nContext.Provider>
  );
  return { ...view, apis, assignLocation };
}
