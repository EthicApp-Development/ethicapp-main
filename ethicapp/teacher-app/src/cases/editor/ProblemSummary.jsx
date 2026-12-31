import { useTranslation } from '../../i18n/useTranslation.js';
import { goToCaseField } from './caseEditorFocus.js';

function problemLabel(t, problem) {
  const label = t(problem.labelKey);
  return problem.authorNumber ? `${label} (${t('case_editor_author_number', { number: problem.authorNumber })})` : label;
}

/**
 * The problems a refused save found (#1607; frame G), at the top of the
 * form: each a link to its field, wherever it sits on the page. The form
 * moves the focus here when "Guardar" finds problems (useCaseForm).
 *
 * Props: `{ problems, summaryRef }`.
 */
export default function ProblemSummary({ problems, summaryRef }) {
  const { t } = useTranslation();
  if (problems.length === 0) {
    return null;
  }
  return (
    <section
      ref={summaryRef}
      className="alert alert-danger case-editor-problems"
      aria-labelledby="case-editor-problems-title"
      tabIndex={-1}
    >
      <h2 id="case-editor-problems-title" className="case-editor-problems-title">
        {problems.length === 1
          ? t('case_editor_problems_heading_one')
          : t('case_editor_problems_heading_other', { count: problems.length })}
      </h2>
      <ul className="mb-0">
        {problems.map((problem) => (
          <li key={problem.id}>
            <a
              href={`#${problem.fieldId}`}
              className="alert-link"
              onClick={(event) => {
                event.preventDefault();
                goToCaseField(problem.fieldId);
              }}
            >
              {problemLabel(t, problem)}
            </a>
            {`: ${t(problem.messageKey)}`}
          </li>
        ))}
      </ul>
    </section>
  );
}
