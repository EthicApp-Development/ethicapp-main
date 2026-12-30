import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nContext } from '@ethicapp/shared/i18n/i18nContext.js';
import { ApiError, API_ERROR_KINDS } from '../../../api/apiError.js';
import { installMatchMedia } from '../../../dashboard/page/__tests__/fakeMatchMedia.js';
import DesignEditorPage from '../DesignEditorPage.jsx';
import { PhaseServicesContext } from '../phase/phaseServices.js';
import { quietPhaseServices } from '../phase/__tests__/phaseTestSupport.js';
import { designEntry, ENGLISH, fakeDesignsApi, sampleDesign } from './editorTestSupport.jsx';

// A data router, as the teacher app's: the editor's leave guard uses
// react-router's blocker.
function renderPage(path, api) {
  const router = createMemoryRouter(
    [{ path: 'designs/:id/edit', element: <DesignEditorPage api={api} /> }],
    { initialEntries: [path] }
  );
  return render(
    <I18nContext.Provider value={ENGLISH}>
      <PhaseServicesContext.Provider value={quietPhaseServices()}>
        <RouterProvider router={router} />
      </PhaseServicesContext.Provider>
    </I18nContext.Provider>
  );
}

describe('DesignEditorPage', () => {
  beforeEach(() => {
    installMatchMedia(1366);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads the design of the route and opens the editor', async () => {
    const api = fakeDesignsApi({ entry: designEntry(sampleDesign().document) });
    renderPage('/designs/41/edit', api);

    expect(screen.getByRole('status')).toHaveTextContent('Loading...');
    expect(await screen.findByRole('heading', { level: 1, name: 'Reporting a colleague' })).toBeInTheDocument();
    expect(api.getWithTags).toHaveBeenCalledWith(41);
  });

  it('says the page does not exist for an id that is not one, without a request', () => {
    const api = fakeDesignsApi({ entry: null });
    renderPage('/designs/abc/edit', api);

    expect(screen.getByRole('heading', { name: 'Page Not Found (404)' })).toBeInTheDocument();
    expect(api.getWithTags).not.toHaveBeenCalled();
  });

  it('says the page does not exist when the server answers 404', async () => {
    const api = fakeDesignsApi({ error: new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status: 404 }) });
    renderPage('/designs/41/edit', api);

    expect(await screen.findByRole('heading', { name: 'Page Not Found (404)' })).toBeInTheDocument();
  });

  it('offers to try again when the design could not be loaded', async () => {
    const user = userEvent.setup();
    const api = fakeDesignsApi({ error: new ApiError({ kind: API_ERROR_KINDS.NETWORK }) });
    renderPage('/designs/41/edit', api);

    expect(await screen.findByRole('alert')).toHaveTextContent('The design could not be loaded.');
    api.getWithTags.mockResolvedValue(designEntry(sampleDesign().document));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Reporting a colleague' })).toBeInTheDocument();
  });

  it('does not open another teacher\'s design', async () => {
    const api = fakeDesignsApi({ entry: designEntry(sampleDesign().document, { userOwned: false }) });
    renderPage('/designs/41/edit', api);

    expect(await screen.findByRole('alert')).toHaveTextContent('This design belongs to another teacher');
  });
});
