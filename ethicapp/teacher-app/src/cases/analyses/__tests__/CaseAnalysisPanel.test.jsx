// One analysis tab's panel (#1605), as the AngularJS `case-analysis-panel`
// (#651) shows it: each state, "Generate again" and its outcomes, the views
// of the allowlisted components and the generic view of any other.
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CASE_ANALYSIS_COMPONENTS } from '@ethicapp/teacher-helpers/case-analyses.js';
import CaseAnalysisPanel from '../CaseAnalysisPanel.jsx';
import { CASE_ANALYSIS_VIEWS, registeredCaseAnalysisView } from '../caseAnalysisViews.js';
import {
  analysis,
  ENGLISH,
  fakeCaseAnalysesApi,
  quietLogger,
  refusal,
  renderIn,
  SERVICES,
  SPANISH,
  summaryOf
} from './analysesTestSupport.jsx';

const t = SPANISH.t;

function renderPanel(entry, { props = {}, language = SPANISH, api = fakeCaseAnalysesApi([entry]) } = {}) {
  const handlers = {
    onGenerate: vi.fn(async () => 'accepted'),
    onRemove: vi.fn(),
    onAnalysisChanged: vi.fn()
  };
  const view = renderIn(
    <CaseAnalysisPanel
      caseId={7}
      summary={summaryOf(entry)}
      removable
      caseAnalysesApi={api}
      logger={quietLogger}
      {...handlers}
      {...props}
    />,
    language
  );
  return { ...view, api, ...handlers };
}

const generateButton = () => screen.queryByRole('button', { name: t('case_analysis_generate_again') });

describe('the analysis panel\'s states', () => {
  it('shows a ready analysis with its dates and its view, and reads its document once', async () => {
    const entry = analysis(SERVICES.mock, { reviewedAt: '2026-11-04T10:00:00.000Z' });
    const { api } = renderPanel(entry);

    expect(await screen.findByText(t('case_analysis_mock_note'))).toBeInTheDocument();
    expect(screen.getByText(t('case_analysis_status_ready'))).toBeInTheDocument();
    expect(document.body).toHaveTextContent(/Generado el 2026-11-0\d \d\d:\d\d · editado el 2026-11-0\d \d\d:\d\d/);
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.getByText('640')).toBeInTheDocument();
    expect(screen.getByText('A nurse in a public hospital ward...')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith(7, SERVICES.mock.id);
    expect(generateButton()).toBeEnabled();
  });

  it('says a generation is running, with the previous result below it', async () => {
    const entry = analysis(SERVICES.mock, { status: 'processing', generatedAt: '2026-11-03T14:00:00.000Z', document: { wordCount: 3 } });
    const api = fakeCaseAnalysesApi([entry]);
    api.get.mockResolvedValueOnce({ serviceId: SERVICES.mock.id, status: 'ready', generatedAt: '2026-11-03T14:00:00.000Z', document: { wordCount: 3 } });
    renderPanel(entry, { api });

    expect(await screen.findByText(t('case_analysis_mock_note'))).toBeInTheDocument();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(t('case_analysis_pending_message'));
    expect(status).toHaveTextContent(t('case_analysis_previous_result_note'));
    expect(generateButton()).toBeNull();
  });

  it('says a first generation is running, without a previous result', async () => {
    const { api } = renderPanel(analysis(SERVICES.topicListing, { status: 'requested' }));

    await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
    expect(screen.getByRole('status')).toHaveTextContent(t('case_analysis_pending_message'));
    expect(screen.getByRole('status')).not.toHaveTextContent(t('case_analysis_previous_result_note'));
    expect(screen.getByText(t('case_analysis_status_requested'))).toBeInTheDocument();
  });

  it('says a stale generation seems stuck, and offers to generate it again', async () => {
    renderPanel(analysis(SERVICES.topicListing, { status: 'processing', stale: true }));

    expect(await screen.findByText(t('case_analysis_stuck_message'))).toBeInTheDocument();
    expect(generateButton()).toBeEnabled();
  });

  it('says why a generation failed, with the service\'s message', async () => {
    renderPanel(analysis(SERVICES.evaluation, { status: 'failed', errorCode: 'timeout', errorMessage: 'No answer in 600 s.' }));

    expect(await screen.findByText(t('case_analysis_failed_message'))).toBeInTheDocument();
    expect(document.body).toHaveTextContent(t('case_analysis_error_timeout'));
    expect(document.body).toHaveTextContent(t('case_analysis_error_detail', { message: 'No answer in 600 s.' }));
    expect(screen.getByText(t('case_analysis_status_failed'))).toBeInTheDocument();
  });

  it('says when the latest generation failed and the previous result is shown', async () => {
    renderPanel(analysis(SERVICES.mock, { errorCode: 'unheard-of-code' }));

    expect(await screen.findByText(t('case_analysis_latest_failed_message'))).toBeInTheDocument();
    expect(document.body).toHaveTextContent(t('case_analysis_error_generic'));
    expect(screen.getByText(t('case_analysis_status_ready_with_error'))).toBeInTheDocument();
    expect(screen.getByText(t('case_analysis_mock_note'))).toBeInTheDocument();
  });

  it('says when the service cannot generate it again', async () => {
    renderPanel(analysis(SERVICES.mock, { usable: false }));

    expect(await screen.findByText(t('case_analysis_service_unavailable_note'))).toBeInTheDocument();
    expect(generateButton()).toBeNull();
  });

  it('shows an unknown status as such', async () => {
    renderPanel(analysis(SERVICES.mock, { status: 'archived', document: null }));

    expect(await screen.findByText(t('case_analysis_status_unknown'))).toBeInTheDocument();
  });

  it('says when the analysis cannot be read, and reads it again on "Retry"', async () => {
    const entry = analysis(SERVICES.mock);
    const api = fakeCaseAnalysesApi([entry]);
    api.get.mockRejectedValueOnce(refusal(500));
    renderPanel(entry, { api });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('case_analysis_load_failed'));
    fireEvent.click(within(alert).getByRole('button', { name: t('case_analysis_retry') }));

    expect(await screen.findByText(t('case_analysis_mock_note'))).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reads the document again when the list reports another state', async () => {
    const entry = analysis(SERVICES.topicListing, { status: 'processing' });
    const { api, rerender } = renderPanel(entry);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));

    api.finish(SERVICES.topicListing);
    rerender(
      <CaseAnalysisPanel caseId={7} summary={summaryOf(api.entries[0])} caseAnalysesApi={api} logger={quietLogger} />
    );

    expect(await screen.findByText('Informed consent')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('is written in English too', async () => {
    renderPanel(analysis(SERVICES.mock), { language: ENGLISH });

    expect(await screen.findByText(ENGLISH.t('case_analysis_mock_note'))).toBeInTheDocument();
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove analysis' })).toBeInTheDocument();
  });
});

describe('"Generate again"', () => {
  it('asks first, warning that the result replaces the current one, and hands the request to the tabs', async () => {
    const { onGenerate } = renderPanel(analysis(SERVICES.mock));
    await screen.findByText(t('case_analysis_mock_note'));

    fireEvent.click(generateButton());
    const confirmation = screen.getByRole('group', { name: t('case_analysis_generate_again') });
    expect(confirmation).toHaveTextContent(t('case_analysis_generate_confirm_replace'));
    fireEvent.click(within(confirmation).getByRole('button', { name: t('cancel') }));
    expect(screen.queryByRole('group', { name: t('case_analysis_generate_again') })).toBeNull();
    expect(onGenerate).not.toHaveBeenCalled();

    fireEvent.click(generateButton());
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: t('case_analysis_generate_confirm_action') }));

    await vi.waitFor(() => expect(onGenerate).toHaveBeenCalledWith(SERVICES.mock.id));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks without the warning when there is no result yet', async () => {
    renderPanel(analysis(SERVICES.evaluation, { status: 'failed', errorCode: 'timeout' }));
    await screen.findByText(t('case_analysis_failed_message'));

    fireEvent.click(generateButton());
    expect(screen.getByRole('group')).toHaveTextContent(t('case_analysis_generate_confirm'));
    expect(screen.getByRole('group')).not.toHaveTextContent(t('case_analysis_generate_confirm_replace'));
  });

  it.each([
    ['busy', 'case_analysis_generate_busy', 'alert-warning'],
    ['disabled', 'case_analysis_generate_disabled', 'alert-warning']
  ])('says so when the generation is %s', async (outcome, key, alertClass) => {
    const { onGenerate } = renderPanel(analysis(SERVICES.mock));
    onGenerate.mockResolvedValueOnce(outcome);
    await screen.findByText(t('case_analysis_mock_note'));

    fireEvent.click(generateButton());
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: t('case_analysis_generate_confirm_action') }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t(key));
    expect(alert).toHaveClass(alertClass);
  });

  it('says so when the request fails', async () => {
    const { onGenerate } = renderPanel(analysis(SERVICES.mock));
    onGenerate.mockRejectedValueOnce(refusal(500));
    await screen.findByText(t('case_analysis_mock_note'));

    fireEvent.click(generateButton());
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: t('case_analysis_generate_confirm_action') }));

    expect(await screen.findByRole('alert')).toHaveTextContent(t('case_analysis_generate_failed'));
  });
});

describe('the views', () => {
  it('registers a view for each name of the AngularJS allowlist, and no other', () => {
    expect(Object.keys(CASE_ANALYSIS_VIEWS).sort()).toEqual(Object.keys(CASE_ANALYSIS_COMPONENTS).sort());
    expect(registeredCaseAnalysisView('case-topic-listing')).toBe('case-topic-listing');
    expect(registeredCaseAnalysisView('toString')).toBeNull();
    expect(registeredCaseAnalysisView('<script>')).toBeNull();
    expect(registeredCaseAnalysisView(null)).toBeNull();
  });

  it('shows the document of an unknown component in the generic view', async () => {
    renderPanel(analysis(SERVICES.unknown));

    expect(await screen.findByText(t('case_analysis_generic_note'))).toBeInTheDocument();
    const fields = screen.getAllByRole('term').map((term) => term.textContent);
    expect(fields).toEqual(['score', 'notes']);
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(document.querySelector('pre')).toHaveTextContent('"length": "short"');
  });

  it('shows a document that is not an object, and says when it is empty', async () => {
    const { unmount } = renderPanel(analysis(SERVICES.unknown, { document: 'Plain text result' }));
    expect(await screen.findByText('Plain text result')).toBeInTheDocument();
    expect(screen.queryByRole('term')).toBeNull();
    unmount();

    renderPanel(analysis(SERVICES.unknown, { document: {} }));
    expect(await screen.findByText(t('case_analysis_generic_empty'))).toBeInTheDocument();
  });

  it('hands "Remove analysis" to the tabs, and offers it only to the creator', async () => {
    const { onRemove, unmount } = renderPanel(analysis(SERVICES.mock));
    await screen.findByText(t('case_analysis_mock_note'));
    fireEvent.click(screen.getByRole('button', { name: t('case_analysis_remove_action') }));
    expect(onRemove).toHaveBeenCalledWith(SERVICES.mock.id);
    unmount();

    renderPanel(analysis(SERVICES.mock), { props: { removable: false } });
    await screen.findByText(t('case_analysis_mock_note'));
    expect(screen.queryByRole('button', { name: t('case_analysis_remove_action') })).toBeNull();
  });
});
