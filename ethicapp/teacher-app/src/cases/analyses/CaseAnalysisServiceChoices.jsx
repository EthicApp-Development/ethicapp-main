import { useId } from 'react';
import {
  caseAnalysisServiceDescription,
  caseAnalysisServiceLabel,
  caseAnalysisServiceUsesLlm
} from '@ethicapp/teacher-helpers/case-analysis-options.js';
import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * The case-scoped services to choose from (#1605), the list of the AngularJS
 * `case-analysis-options` (#650, #1039) without its switch: one checkbox per
 * service, named by its label and description in the page's language, the
 * notice of the services that use a language model, the choice's error and
 * the data notice.
 *
 * - `services`: the services offered, in order.
 * - `selection`, `onChange(selection)`: service id → chosen (`true`), the
 *   form model's `analysisSelection`.
 * - `errorKey`: the choice's error, shown with the checkboxes invalid, or
 *   null.
 */
export default function CaseAnalysisServiceChoices({ services, selection, onChange, errorKey = null }) {
  const { t, locale } = useTranslation();
  const baseId = useId();
  const labelId = `${baseId}-label`;
  const errorId = `${baseId}-error`;

  return (
    <div className="case-analysis-choices" role="group" aria-labelledby={labelId}>
      <p id={labelId}><strong>{t('case_analysis_tools_label')}</strong></p>
      {services.map((service) => {
        const controlId = `${baseId}-service-${service.id}`;
        const description = caseAnalysisServiceDescription(service, locale);
        return (
          <div className="form-check case-analysis-choice" key={service.id} data-service-id={service.id}>
            <input
              id={controlId}
              className={`form-check-input${errorKey ? ' is-invalid' : ''}`}
              type="checkbox"
              checked={selection[service.id] === true}
              aria-invalid={errorKey ? 'true' : undefined}
              aria-describedby={errorKey ? errorId : undefined}
              onChange={(event) => onChange({ ...selection, [service.id]: event.target.checked })}
            />
            <label className="form-check-label" htmlFor={controlId}>
              <strong>{caseAnalysisServiceLabel(service, locale)}</strong>
              {description && <span>{` - ${description}`}</span>}
            </label>
            {caseAnalysisServiceUsesLlm(service) && <p className="form-text mt-0">{t('case_analysis_llm_notice')}</p>}
          </div>
        );
      })}
      {errorKey && (
        // case_analysis_add_select_tool, case_analysis_validation_select_tool
        <p id={errorId} className="form-text text-danger" role="alert">{t(errorKey)}</p>
      )}
      <div className="alert alert-info mt-3 mb-0">
        <i className="fa-solid fa-circle-info me-1" aria-hidden="true" />
        {t('case_analysis_data_notice')}
      </div>
    </div>
  );
}
