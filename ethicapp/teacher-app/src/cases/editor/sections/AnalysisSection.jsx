import {
  caseAnalysisServiceDescription,
  caseAnalysisServiceLabel,
  caseAnalysisServiceUsesLlm
} from '@ethicapp/teacher-helpers/case-analysis-options.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { CASE_FORM_FIELD_IDS, problemMessagesAt } from '../caseForm.js';
import EditorSection from './EditorSection.jsx';
import FieldMessages from './FieldMessages.jsx';
import { messagesId } from './fieldProps.js';

const TOOLS_ID = CASE_FORM_FIELD_IDS.analysisTools;

/**
 * "Análisis con IA" (#1607), on the create page only (decision of
 * 2026-12-31, question 5), a port of `case-analysis-options`: the switch,
 * then the case-scoped services to run on the new case, with the data
 * notice. Turned on, at least one service is required. Nothing when no
 * service can analyse cases. The edit page shows a line pointing to the
 * case view instead (CaseForm).
 *
 * Props: `{ value, onChange(patch), problems, services }`: `services` from
 * GET /external-services?scope=case, null while they load.
 */
export default function AnalysisSection({ value, onChange, problems, services }) {
  const { t, locale } = useTranslation();
  if (!Array.isArray(services) || services.length === 0) {
    return null;
  }
  const messages = problemMessagesAt(problems, TOOLS_ID);
  const invalid = messages.length > 0;
  const selection = value.analysisSelection ?? {};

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
        <div id={TOOLS_ID} className="case-editor-field" role="group" aria-labelledby={`${TOOLS_ID}-label`} tabIndex={-1}>
          <p id={`${TOOLS_ID}-label`} className="fw-semibold mb-2">{t('case_analysis_tools_label')}</p>
          {services.map((service) => {
            const id = `case-editor-analysis-service-${service.id}`;
            const description = caseAnalysisServiceDescription(service, locale);
            return (
              <div key={service.id} className="form-check mb-2" data-service-id={service.id}>
                <input
                  id={id}
                  type="checkbox"
                  className={`form-check-input${invalid ? ' is-invalid' : ''}`}
                  checked={selection[service.id] === true}
                  aria-invalid={invalid ? 'true' : undefined}
                  aria-describedby={invalid ? messagesId(TOOLS_ID) : undefined}
                  onChange={(event) => onChange({
                    analysisSelection: { ...selection, [service.id]: event.target.checked }
                  })}
                />
                <label className="form-check-label" htmlFor={id}>
                  <strong>{caseAnalysisServiceLabel(service, locale)}</strong>
                  {description && <span>{` - ${description}`}</span>}
                </label>
                {caseAnalysisServiceUsesLlm(service) && <p className="form-text mb-0">{t('case_analysis_llm_notice')}</p>}
              </div>
            );
          })}
          <FieldMessages fieldId={TOOLS_ID} messageKeys={messages} />
          <div className="alert alert-info mt-3 mb-0">
            <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
            {t('case_analysis_data_notice')}
          </div>
        </div>
      )}
    </EditorSection>
  );
}
