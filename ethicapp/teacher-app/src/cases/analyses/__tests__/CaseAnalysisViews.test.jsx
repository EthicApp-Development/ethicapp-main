// The views of the Case Analyst analyses (#1605): the case evaluation
// (#844), and the evidence inventory (#652) and topic listing (#845) with
// the edits they store with PUT, as the AngularJS views show and store them.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CaseEvaluationView from '../views/CaseEvaluationView.jsx';
import EvidenceInventoryView from '../views/EvidenceInventoryView.jsx';
import TopicListingView from '../views/TopicListingView.jsx';
import {
  analysis,
  detailOf,
  ENGLISH,
  fakeCaseAnalysesApi,
  quietLogger,
  refusal,
  renderIn,
  SERVICES,
  SPANISH
} from './analysesTestSupport.jsx';

const t = SPANISH.t;

function renderView(View, entry, { language = SPANISH } = {}) {
  const api = fakeCaseAnalysesApi([entry]);
  const onAnalysisUpdated = vi.fn();
  const view = renderIn(
    <View
      analysis={detailOf(entry)}
      caseId={7}
      onAnalysisUpdated={onAnalysisUpdated}
      caseAnalysesApi={api}
      logger={quietLogger}
    />,
    language
  );
  return { ...view, api, onAnalysisUpdated };
}

const button = (name) => screen.getByRole('button', { name });

describe('the case evaluation', () => {
  it('shows the final feedback, the issues by priority and each evaluator\'s criteria', () => {
    renderView(CaseEvaluationView, analysis(SERVICES.evaluation));

    expect(screen.getByRole('heading', { name: t('case_evaluation_summary_title') })).toBeInTheDocument();
    expect(screen.getByText('The case presents a clear dilemma with two defensible positions.')).toBeInTheDocument();
    const recommendations = within(screen.getByRole('heading', { name: t('case_evaluation_recommendations_title') }).parentElement)
      .getAllByRole('listitem');
    expect(recommendations.map((item) => item.querySelector('.case-evaluation-text').textContent)).toEqual([
      'Give the nurse\'s colleague a voice of her own.',
      'Shorten the opening.'
    ]);
    expect(recommendations[0]).toHaveTextContent(t('case_evaluation_priority', { priority: 1 }));
    expect(recommendations[0]).toHaveTextContent('The colleague says nothing during the meeting.');

    expect(screen.getByRole('heading', { name: t('case_evaluation_issues_title') })).toBeInTheDocument();
    expect(screen.getByText('The decision is resolved too early.')).toBeInTheDocument();
    expect(screen.getByText('Readers have little room to weigh the options.')).toBeInTheDocument();
    expect(document.body).toHaveTextContent(
      `${t('case_evaluation_supported_by')}: ${t('case_evaluation_criterion_decision_complexity')}, New criterion`
    );

    expect(screen.getByRole('heading', { name: t('case_evaluation_criteria_title') })).toBeInTheDocument();
    const evaluator = document.querySelector('details');
    expect(within(evaluator).getByText(t('case_evaluation_evaluator_prompt001'))).toBeInTheDocument();
    expect(evaluator).toHaveTextContent(t('case_evaluation_criteria_count_one', { count: 1 }));
    expect(evaluator).toHaveTextContent('Add a cost to the better option.');
  });

  it('says when no issue was selected, and leaves out the criteria it does not have', () => {
    renderView(CaseEvaluationView, analysis(SERVICES.evaluation, { document: { synthesis: { finalFeedback: { summary: 'Fine.' } } } }));

    expect(screen.getByText(t('case_evaluation_no_issues'))).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: t('case_evaluation_criteria_title') })).toBeNull();
    expect(screen.queryByRole('heading', { name: t('case_evaluation_recommendations_title') })).toBeNull();
  });
});

describe('the evidence inventory', () => {
  it('shows the facts by theme with their quotes, and the exclusions', () => {
    renderView(EvidenceInventoryView, analysis(SERVICES.evidenceInventory));

    expect(screen.getByText(t('case_evidence_inventory_state_draft'))).toBeInTheDocument();
    expect(document.body).toHaveTextContent(t('case_evidence_inventory_counts', { facts: 2, exclusions: 1 }));
    expect(screen.getByText(t('case_evidence_inventory_draft_message'))).toBeInTheDocument();
    expect(document.body).toHaveTextContent(t('case_evidence_inventory_quotes_not_found_summary', { count: 1 }));
    expect(screen.getByRole('heading', { name: t('case_evidence_inventory_facts') })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 5 }).map((heading) => heading.textContent)).toEqual(['Setting', 'People']);
    expect(document.body).toHaveTextContent('Hospital ward: The case takes place in a public hospital ward.');
    expect(document.body).toHaveTextContent('in the ward of a public hospital');
    expect(screen.getAllByText(t('case_evidence_inventory_quote_not_found'))).toHaveLength(1);
    expect(document.body).toHaveTextContent(`${t('case_evidence_inventory_counting_note')}: One nurse.`);
    expect(screen.getByRole('heading', { name: t('case_evidence_inventory_exclusions') })).toBeInTheDocument();
    expect(document.body).toHaveTextContent('Salary: The nurse\'s salary.');
    expect(document.body).toHaveTextContent('The case never mentions it.');
  });

  it('stores the teacher\'s edits with PUT and shows the inventory as reviewed', async () => {
    const entry = analysis(SERVICES.evidenceInventory);
    const { api, onAnalysisUpdated, rerender } = renderView(EvidenceInventoryView, entry);

    fireEvent.click(button(t('edit')));
    const statements = screen.getAllByLabelText(t('case_evidence_inventory_field_statement'));
    fireEvent.change(statements[0], { target: { value: '  The case takes place in a ward.  ' } });
    fireEvent.click(button(t('case_evidence_inventory_add_fact')));
    const groups = screen.getAllByLabelText(t('case_evidence_inventory_field_group'));
    expect(groups[2]).toHaveValue('People');
    fireEvent.change(screen.getAllByLabelText(t('case_evidence_inventory_field_statement'))[2], { target: { value: 'A doctor is told.' } });
    fireEvent.click(within(screen.getAllByRole('group')[1]).getByRole('button', { name: t('case_evidence_inventory_remove') }));
    fireEvent.click(button(t('case_evidence_inventory_save_reviewed')));

    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    const [caseId, serviceId, document] = api.save.mock.calls[0];
    expect([caseId, serviceId]).toEqual([7, SERVICES.evidenceInventory.id]);
    expect(document).toEqual({
      schemaVersion: 'evidence-inventory/v1',
      facts: [
        { ...evidenceFact(0), statement: 'The case takes place in a ward.' },
        evidenceFact(1),
        { id: '', group: 'People', label: '', statement: 'A doctor is told.', sourceQuote: '', countingNote: '' }
      ],
      exclusions: []
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(t('case_evidence_inventory_saved'));
    expect(onAnalysisUpdated)
      .toHaveBeenCalledWith(expect.objectContaining({ document, reviewedAt: expect.any(String) }));

    rerender(
      <EvidenceInventoryView
        analysis={onAnalysisUpdated.mock.calls[0][0]}
        caseId={7}
        caseAnalysesApi={api}
        logger={quietLogger}
      />
    );
    expect(screen.getByText(t('case_evidence_inventory_state_reviewed'))).toBeInTheDocument();
    expect(screen.queryByText(t('case_evidence_inventory_draft_message'))).toBeNull();
  });

  it('refuses a fact without a statement before sending anything', async () => {
    const { api } = renderView(EvidenceInventoryView, analysis(SERVICES.evidenceInventory));

    fireEvent.click(button(t('edit')));
    const statement = screen.getAllByLabelText(t('case_evidence_inventory_field_statement'))[1];
    fireEvent.change(statement, { target: { value: '   ' } });
    fireEvent.click(button(t('case_evidence_inventory_save_reviewed')));

    expect(screen.getByRole('alert')).toHaveTextContent(t('case_evidence_inventory_required_statements'));
    expect(statement).toHaveAttribute('aria-invalid', 'true');
    expect(api.save).not.toHaveBeenCalled();
  });

  it('shows the server\'s problems when it refuses the inventory, and drops the draft on "Cancel"', async () => {
    const { api } = renderView(EvidenceInventoryView, analysis(SERVICES.evidenceInventory));
    api.save.mockRejectedValueOnce(refusal(400, 'CASE_ANALYSIS_DOCUMENT_INVALID', {
      status: 'err',
      code: 'CASE_ANALYSIS_DOCUMENT_INVALID',
      details: ['facts[0].sourceQuote is not in the case text.']
    }));

    fireEvent.click(button(t('edit')));
    fireEvent.click(button(t('case_evidence_inventory_save_reviewed')));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(t('case_evidence_inventory_error_invalid'));
    expect(within(alert).getByRole('listitem')).toHaveTextContent('facts[0].sourceQuote is not in the case text.');

    fireEvent.click(button(t('cancel')));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button(t('edit'))).toBeInTheDocument();
  });

  it('is not editable while a generation runs', () => {
    renderView(EvidenceInventoryView, analysis(SERVICES.evidenceInventory, {
      status: 'processing',
      document: { facts: [], exclusions: [] }
    }));

    expect(screen.queryByRole('button', { name: t('edit') })).toBeNull();
    expect(screen.getByText(t('case_evidence_inventory_no_facts'))).toBeInTheDocument();
    expect(screen.getByText(t('case_evidence_inventory_no_exclusions'))).toBeInTheDocument();
  });

  it('is written in English too', () => {
    renderView(EvidenceInventoryView, analysis(SERVICES.evidenceInventory), { language: ENGLISH });

    expect(screen.getByRole('heading', { name: 'Facts of the case' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });
});

function evidenceFact(index) {
  return analysis(SERVICES.evidenceInventory).document.facts[index];
}

describe('the topic listing', () => {
  it('shows the topics in order with their count', () => {
    renderView(TopicListingView, analysis(SERVICES.topicListing));

    expect(document.body).toHaveTextContent(t('case_topic_listing_count_other', { count: 2 }));
    expect(screen.getByText(t('case_topic_listing_draft_message'))).toBeInTheDocument();
    const topics = screen.getAllByRole('listitem');
    expect(topics).toHaveLength(2);
    expect(topics[0]).toHaveTextContent('T1Informed consentWhether the patient agreed.');
    expect(topics[1]).toHaveTextContent('Loyalty to colleagues');
  });

  it('reorders, adds and removes topics, and stores the listing with PUT', async () => {
    const { api, onAnalysisUpdated } = renderView(TopicListingView, analysis(SERVICES.topicListing));

    fireEvent.click(button(t('edit')));
    const names = () => screen.getAllByLabelText(t('case_topic_listing_field_topic'));
    await waitFor(() => expect(names()[0]).toHaveFocus());

    fireEvent.click(button(`${t('case_topic_listing_move_down')}: Informed consent`));
    expect(names().map((input) => input.value)).toEqual(['Loyalty to colleagues', 'Informed consent']);
    expect(document.querySelector('[aria-live="polite"]'))
      .toHaveTextContent(`${t('case_topic_listing_moved_announcement', { position: 2, count: 2 })} Informed consent`);
    await waitFor(() => expect(button(`${t('case_topic_listing_move_up')}: Informed consent`)).toHaveFocus());

    fireEvent.click(button(t('case_topic_listing_add_topic')));
    expect(document.querySelector('[aria-live="polite"]'))
      .toHaveTextContent(t('case_topic_listing_added_announcement', { position: 3 }));
    await waitFor(() => expect(names()[2]).toHaveFocus());
    fireEvent.change(names()[2], { target: { value: ' Truth telling ' } });
    fireEvent.change(screen.getAllByLabelText(t('case_topic_listing_field_description'))[2], { target: { value: 'What the patient is told.' } });

    fireEvent.click(button(`${t('case_topic_listing_remove')}: Loyalty to colleagues`));
    expect(document.querySelector('[aria-live="polite"]'))
      .toHaveTextContent(`${t('case_topic_listing_removed_announcement')} Loyalty to colleagues`);

    fireEvent.click(button(t('case_topic_listing_save_reviewed')));

    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    expect(api.save).toHaveBeenCalledWith(7, SERVICES.topicListing.id, {
      schemaVersion: 'topic-listing/v1',
      language: 'en',
      topics: [
        { id: 'T1', topic: 'Informed consent', description: 'Whether the patient agreed.' },
        { topic: 'Truth telling', description: 'What the patient is told.' }
      ]
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(t('case_topic_listing_saved'));
    expect(onAnalysisUpdated).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button(t('edit'))).toHaveFocus());
  });

  it('keeps one topic at least, and twenty at most', () => {
    const many = Array.from({ length: 20 }, (_value, index) => ({ id: `T${index + 1}`, topic: `Topic ${index + 1}`, description: 'D' }));
    const { unmount } = renderView(TopicListingView, analysis(SERVICES.topicListing, { document: { topics: many } }));
    fireEvent.click(button(t('edit')));
    expect(button(t('case_topic_listing_add_topic'))).toBeDisabled();
    expect(document.body).toHaveTextContent(t('case_topic_listing_limits', { max: 20 }));
    unmount();

    renderView(TopicListingView, analysis(SERVICES.topicListing, { document: { topics: [many[0]] } }));
    fireEvent.click(button(t('edit')));
    expect(button(`${t('case_topic_listing_remove')}: Topic 1`)).toBeDisabled();
  });

  it('refuses a topic without a name before sending anything', () => {
    const { api } = renderView(TopicListingView, analysis(SERVICES.topicListing));

    fireEvent.click(button(t('edit')));
    fireEvent.change(screen.getAllByLabelText(t('case_topic_listing_field_topic'))[0], { target: { value: '' } });
    fireEvent.click(button(t('case_topic_listing_save_reviewed')));

    expect(screen.getByRole('alert')).toHaveTextContent(t('case_topic_listing_required'));
    expect(button(`${t('case_topic_listing_move_down')}: ${t('case_topic_listing_topic_fallback', { position: 1 })}`))
      .toBeInTheDocument();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('says so when a generation started meanwhile', async () => {
    const { api } = renderView(TopicListingView, analysis(SERVICES.topicListing));
    api.save.mockRejectedValueOnce(refusal(409, 'CASE_ANALYSIS_PROCESSING'));

    fireEvent.click(button(t('edit')));
    fireEvent.click(button(t('case_topic_listing_save_reviewed')));

    expect(await screen.findByRole('alert')).toHaveTextContent(t('case_topic_listing_error_processing'));
    expect(screen.getAllByLabelText(t('case_topic_listing_field_topic'))).toHaveLength(2);
  });
});
