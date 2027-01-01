import { Link } from 'react-router';
import { casesLibraryTarget } from '../../cases/caseLinks.js';
import EditorSection from '../../cases/editor/sections/EditorSection.jsx';
import { NEW_DESIGN_CASE_ARCHIVED, NEW_DESIGN_CASE_LOAD_FAILED } from '../../cases/model/newDesignFromCase.js';
import { CASES_TAB_ARCHIVED } from '../../cases/model/casesTable.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { newCaseTarget } from '../designLinks.js';
import { CASE_SELECTOR_VARIANTS } from './caseChoice.js';
import CaseSearchSelector from './CaseSearchSelector.jsx';

/**
 * Why the case of `?caseId=`, or of a refused create, is not chosen (frames
 * F and G of docs/design/design-create/), as a warning at the top of the
 * section: the teacher's own archived case offers "Ver casos archivados",
 * a failed load "Reintentar".
 */
function CaseNotice({ messageKey, onRetry }) {
  const { t } = useTranslation();
  return (
    <div className="alert alert-warning design-case-notice" role="alert">
      <p className="mb-0">{t(messageKey)}</p>
      {messageKey === NEW_DESIGN_CASE_ARCHIVED && (
        <Link className="btn btn-outline-secondary btn-sm mt-2" to={casesLibraryTarget({ tab: CASES_TAB_ARCHIVED })}>
          {t('design_create_case_view_archived')}
        </Link>
      )}
      {messageKey === NEW_DESIGN_CASE_LOAD_FAILED && (
        <button type="button" className="btn btn-outline-secondary btn-sm mt-2" onClick={onRetry}>
          {t('design_create_case_retry')}
        </button>
      )}
    </div>
  );
}

/**
 * "Caso", marked optional (#1644, frames A to I of
 * docs/design/design-create/): the notice of a case that could not be
 * chosen, then the case search with its help text, or the chosen case's
 * preview; "Cargando el caso..." while the case of `?caseId=` loads.
 *
 * Props: `{ selectedCase, fromCaseView, loading, noticeKey, onRetry,
 * onSelect, onClear, casesApi, languages, teacherId }`: `fromCaseView`, the
 * case came with the page's address.
 */
export default function NewDesignCaseSection({
  selectedCase,
  fromCaseView = false,
  loading = false,
  noticeKey = null,
  onRetry,
  onSelect,
  onClear,
  casesApi,
  languages,
  teacherId
}) {
  const { t } = useTranslation();
  const help = (
    <p className="form-text mb-0">
      {t('design_create_case_help')}{' '}
      <Link to={newCaseTarget()} className="fw-semibold">{t('ethical_cases_new_title')}</Link>
    </p>
  );

  return (
    <EditorSection
      sectionId="design-case"
      titleKey="design_create_case_section"
      aside={<span className="case-editor-section-count">{t('case_editor_section_optional')}</span>}
    >
      {noticeKey && <CaseNotice messageKey={noticeKey} onRetry={onRetry} />}
      {loading ? (
        <p className="text-body-secondary mb-0" role="status">{t('design_new_from_case_loading')}</p>
      ) : (
        <CaseSearchSelector
          variant={CASE_SELECTOR_VARIANTS.PREVIEW}
          selectedCase={selectedCase}
          onSelect={onSelect}
          onClear={onClear}
          search={casesApi.search}
          loadRecentCases={casesApi.own}
          languages={languages}
          teacherId={teacherId}
          previewKickerKey={fromCaseView ? 'design_create_case_from_view' : 'design_create_case_chosen'}
          help={help}
        />
      )}
    </EditorSection>
  );
}
