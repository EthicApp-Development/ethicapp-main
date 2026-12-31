import { genericCaseAnalysisFields } from '@ethicapp/teacher-helpers/case-analyses.js';
import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * The read-only view of an analysis whose component has no registered view
 * (#1605), as the AngularJS panel's generic view (#651): one field per
 * top-level key of the document, or the value alone, nested values as
 * indented JSON.
 */
export default function GenericAnalysisView({ document }) {
  const { t } = useTranslation();
  const fields = genericCaseAnalysisFields(document);

  return (
    <div className="case-analysis-generic">
      <p className="text-body-secondary small">{t('case_analysis_generic_note')}</p>
      {fields.length === 0 ? (
        <p className="text-body-secondary">{t('case_analysis_generic_empty')}</p>
      ) : (
        <dl className="case-analysis-fields">
          {fields.map((field, index) => (
            <div className="case-analysis-field" key={field.key ?? `value-${index}`}>
              {field.key !== null && <dt>{field.key}</dt>}
              <dd>{field.structured ? <pre>{field.text}</pre> : <span>{field.text}</span>}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
