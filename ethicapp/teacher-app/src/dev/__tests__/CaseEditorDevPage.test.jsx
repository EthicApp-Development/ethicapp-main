import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import CaseEditorDevPage from '../CaseEditorDevPage.jsx';
import {
  ANALYSIS_SERVICES,
  LANGUAGES,
  LICENSES,
  PROFILE,
  caseFixture
} from '../../cases/editor/__tests__/editorFixtures.js';

function fakeServices(caseItem = caseFixture()) {
  return {
    casesApi: {
      licenses: vi.fn(async () => LICENSES),
      videoSupport: vi.fn(async () => ({ enabled: true })),
      documentSupport: vi.fn(async () => ({ enabled: false })),
      byId: vi.fn(async () => caseItem),
      previewVideo: vi.fn(),
      previewDocument: vi.fn()
    },
    languagesApi: { languages: vi.fn(async () => LANGUAGES) },
    externalServicesApi: { catalog: vi.fn(async () => ANALYSIS_SERVICES) },
    tagsApi: { search: vi.fn(async () => []) },
    loadProfile: vi.fn(async () => PROFILE)
  };
}

function renderPage(path, services) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/dev/case-editor" element={<CaseEditorDevPage services={services} />} />
      </Routes>
    </MemoryRouter>
  );
}

// Outside a translation provider, the form's labels are their keys.
describe('CaseEditorDevPage', () => {
  it('draws the create form on the catalogs and shows what a valid save would send, without sending it', async () => {
    const user = userEvent.setup();
    const services = fakeServices();
    renderPage('/dev/case-editor', services);

    expect(await screen.findByRole('group', { name: 'case_analysis_section' })).toBeInTheDocument();
    expect(services.externalServicesApi.catalog).toHaveBeenCalledWith({ scopes: ['case'], locale: 'en_US' });
    expect(screen.getByText('case_documents_not_configured')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'save' })[0]);
    expect(screen.queryByTestId('case-editor-dev-payload')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'case_editor_problems_heading_other' })).toBeInTheDocument();
  });

  it('draws a case locked by an activity and shows the sharing fields a save would send', async () => {
    const user = userEvent.setup();
    const services = fakeServices();
    renderPage('/dev/case-editor?caseId=42&locked=1', services);

    expect(await screen.findByText('case_editor_locked_title')).toBeInTheDocument();
    expect(services.casesApi.byId).toHaveBeenCalledWith(42);
    expect(services.externalServicesApi.catalog).not.toHaveBeenCalled();

    await user.click(screen.getAllByRole('button', { name: 'case_editor_save_changes' })[0]);
    const payload = screen.getByRole('region', { name: /PATCH \/cases\/:id\/sharing/u });
    expect(JSON.parse(within(payload).getByTestId('case-editor-dev-payload').textContent))
      .toMatchObject({ visibility: 'private', licenseCode: 'CC-BY-4.0' });
  });
});
