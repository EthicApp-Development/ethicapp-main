// The views of the analysis tabs (#1605), keyed by the component name the
// service's manifest gives (`ui.component`). Only the names listed here get
// a view of their own, so the manifest cannot choose arbitrary code; any
// other name gets the panel's generic view. The names are the AngularJS
// allowlist's (CASE_ANALYSIS_COMPONENTS, helpers/case-analyses.js).
//
// A view receives:
//   analysis           the analysis with its document (GET /cases/:id/analyses/:serviceId)
//   caseId             the case being viewed
//   onAnalysisUpdated  call with the analysis PUT answered after storing an edit
//   caseAnalysesApi    to store an edit (`save`)
//   logger
import CaseEvaluationView from './views/CaseEvaluationView.jsx';
import EvidenceInventoryView from './views/EvidenceInventoryView.jsx';
import MockCaseAnalysisView from './views/MockCaseAnalysisView.jsx';
import TopicListingView from './views/TopicListingView.jsx';

export const CASE_ANALYSIS_VIEWS = Object.freeze({
  'mock-case-analysis': MockCaseAnalysisView,
  // Case Analyst: case evaluation (#844).
  'case-evaluation': CaseEvaluationView,
  // Case Analyst: evidence inventory (#652).
  'case-evidence-inventory': EvidenceInventoryView,
  // Case Analyst: topic listing (#845).
  'case-topic-listing': TopicListingView
});

/**
 * `componentName` when CASE_ANALYSIS_VIEWS has a view for it, else null.
 * The panel draws `CASE_ANALYSIS_VIEWS[name]`.
 * @param {unknown} componentName
 * @returns {string|null}
 */
export function registeredCaseAnalysisView(componentName) {
  return typeof componentName === 'string' && Object.hasOwn(CASE_ANALYSIS_VIEWS, componentName)
    ? componentName
    : null;
}
