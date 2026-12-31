import { useTranslation } from '../../../i18n/useTranslation.js';
import CaseAnalysisServiceChoices from '../../analyses/CaseAnalysisServiceChoices.jsx';
import { CASE_FORM_FIELD_IDS, problemMessagesAt } from '../caseForm.js';
import EditorSection from './EditorSection.jsx';

const TOOLS_ID = CASE_FORM_FIELD_IDS.analysisTools;

/**
 * "Análisis con IA" (#1607), on the create page only (decision of
 * 2026-12-31, question 5), a port of `case-analysis-options`: the switch,
 * then the case-scoped services to run on the new case, with the data
 * notice, drawn by the "Add analysis" dialog's list
 * (CaseAnalysisServiceChoices, #1605), so both offer the services alike
 * (#1608). Turned on, at least one service is required. Nothing when no
 * service can analyse cases. The edit page shows a line pointing to the
 * case view instead (CaseForm).
 *
 * Props: `{ value, onChange(patch), problems, services }`: `services` from
 * GET /external-services?scope=case, null while they load.
 */
export default function AnalysisSection({ value, onChange, problems, services }) {
  const { t } = useTranslation();
  if (!Array.isArray(services) || services.length === 0) {
    return null;
  }

  return (
    <EditorSection sectionId="analyses" titleKey="case_analysis_section">
      <div className="form-check form-switch">
        <input
          id="case-editor-analysis-enabled"
          type="checkbox"
          role="switch"
          className="form-check-input"
          checked={value.analysisEnabled === true}
          aria-describedby="case-editor-analysis-help"
          onChange={(event) => onChange({ analysisEnabled: event.target.checked })}
        />
        <label className="form-check-label" htmlFor="case-editor-analysis-enabled">{t('case_analysis_enable')}</label>
      </div>
      <p id="case-editor-analysis-help" className="form-text">
        <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
        {t('case_analysis_choice_help')}
      </p>
      {value.analysisEnabled === true && (
        // The problem summary leads here (CASE_FORM_FIELD_IDS.analysisTools).
        <div id={TOOLS_ID} className="case-editor-field" tabIndex={-1}>
          <CaseAnalysisServiceChoices
            services={services}
            selection={value.analysisSelection ?? {}}
            onChange={(analysisSelection) => onChange({ analysisSelection })}
            errorKey={problemMessagesAt(problems, TOOLS_ID)[0] ?? null}
          />
        </div>
      )}
    </EditorSection>
  );
}
