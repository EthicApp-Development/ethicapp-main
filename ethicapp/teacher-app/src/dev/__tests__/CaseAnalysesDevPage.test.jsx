import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import {
  analysis,
  fakeCaseAnalysesApi,
  fakeExternalServicesApi,
  SERVICES
} from '../../cases/analyses/__tests__/analysesTestSupport.jsx';
import CaseAnalysesDevPage from '../CaseAnalysesDevPage.jsx';

function renderPage() {
  const casesApi = { byId: vi.fn(async (id) => ({ id, title: 'El informe' })) };
  const apis = {
    caseAnalysesApi: fakeCaseAnalysesApi([analysis(SERVICES.mock)]),
    externalServicesApi: fakeExternalServicesApi([SERVICES.mock, SERVICES.topicListing])
  };
  render(
    <MemoryRouter initialEntries={['/dev/cases/7/analyses']}>
      <Routes>
        <Route path="dev/cases/:id/analyses" element={<CaseAnalysesDevPage casesApi={casesApi} apis={apis} />} />
      </Routes>
    </MemoryRouter>
  );
  return { casesApi, apis };
}

describe('CaseAnalysesDevPage', () => {
  it('mounts a case\'s analysis tabs, in either language, and lists the removals', async () => {
    const { casesApi, apis } = renderPage();

    expect(await screen.findByTestId('case-title')).toHaveTextContent('El informe');
    expect(casesApi.byId).toHaveBeenCalledWith(7);
    const mockTab = await screen.findByRole('tab', { name: /^Análisis de prueba/ });
    expect(screen.getByRole('button', { name: 'Agregar análisis' })).toBeInTheDocument();

    fireEvent.click(mockTab);
    expect(screen.getByTestId('active-tab')).toHaveTextContent(SERVICES.mock.id);

    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'en_US' } });
    expect(await screen.findByRole('tab', { name: /^Mock analysis/ })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(await screen.findByRole('button', { name: 'Remove analysis' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove the analysis "Mock analysis"?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove analysis' }));

    await waitFor(() => expect(screen.getByTestId('notices')).toHaveTextContent('Removed the analysis "Mock analysis"'));
    expect(apis.caseAnalysesApi.remove).toHaveBeenCalledWith(7, SERVICES.mock.id);
    expect(screen.getByTestId('active-tab')).toHaveTextContent('@text');

    fireEvent.click(screen.getByLabelText('I created this case'));
    expect(screen.queryByRole('button', { name: 'Add analysis' })).toBeNull();
  });
});
