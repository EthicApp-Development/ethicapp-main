// The case text's words (#1606, epic #1504). The case view draws the case
// text with the shared CaseDocumentViewer (frontend-shared/case-material/),
// which the student app and the dashboard also use with their own texts
// (`sessionDetail.*`). The case view keeps the words of the AngularJS view's
// document viewer, from the teacher catalogs: "Abrir PDF", "El documento se
// está procesando.", and so on.
const CASE_DOCUMENT_KEYS = Object.freeze({
  'sessionDetail.caseDocumentPageAlt': 'ethical_cases_document_page_alt',
  'sessionDetail.caseDocumentPageLabel': 'ethical_cases_document_page_label',
  'sessionDetail.caseDocumentProcessing': 'ethical_cases_document_processing_wait',
  'sessionDetail.caseDocumentProcessingFailed': 'ethical_cases_document_processing_failed_viewer',
  'sessionDetail.caseTab': 'ethical_cases_document_viewer_title',
  'sessionDetail.openCaseInNewTab': 'case_view_open_pdf'
});

/**
 * The translator to give CaseDocumentViewer: the page's `t`, with the
 * viewer's keys read as the case view's.
 * @param {(key: string, params?: object) => string} t
 */
export function caseDocumentTranslator(t) {
  return (key, params) => t(CASE_DOCUMENT_KEYS[key] ?? key, params);
}
