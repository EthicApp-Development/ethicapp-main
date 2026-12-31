import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { emptyCaseForm } from '../caseForm.js';
import AnalysisSection from '../sections/AnalysisSection.jsx';
import { ANALYSIS_SERVICES } from './editorFixtures.js';
import { renderSection } from './editorTestSupport.jsx';

describe('AnalysisSection', () => {
  it('shows nothing while the services load, or when none can analyse cases', () => {
    const { container, unmount } = renderSection(AnalysisSection, { services: null });
    expect(container).toBeEmptyDOMElement();
    unmount();
    expect(renderSection(AnalysisSection, { services: [] }).container).toBeEmptyDOMElement();
  });

  it('offers the services once turned on, with their notices', async () => {
    const user = userEvent.setup();
    const { latest } = renderSection(AnalysisSection, { services: ANALYSIS_SERVICES });

    expect(screen.getByRole('group', { name: 'case_analysis_section' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Case evaluation/u })).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'case_analysis_enable' }));
    expect(screen.getByRole('checkbox', { name: 'Case evaluation - Reviews the case.' })).toBeInTheDocument();
    expect(screen.getByText('case_analysis_llm_notice')).toBeInTheDocument();
    expect(screen.getByText('case_analysis_data_notice')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Topic listing' }));
    await waitFor(() => expect(latest.value).toMatchObject({
      analysisEnabled: true,
      analysisSelection: { 'topic-listing': true }
    }));
  });

  it('requires a service once turned on, after a refused save', () => {
    renderSection(AnalysisSection, {
      services: ANALYSIS_SERVICES,
      value: { ...emptyCaseForm(), analysisEnabled: true },
      showProblems: true
    });

    expect(screen.getByRole('checkbox', { name: 'Topic listing' }))
      .toHaveAccessibleDescription('case_analysis_validation_select_tool');
  });
});
