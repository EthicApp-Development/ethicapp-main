import { useMemo } from 'react';
import { buildCaseEvaluationView } from '@ethicapp/teacher-helpers/case-evaluation.js';
import { useTranslation } from '../../../i18n/useTranslation.js';

// A label of case-evaluation.js: a translation key, or the text to show.
function labelText(t, label) {
  return label?.key ? t(label.key) : label?.fallback ?? '';
}

function Quotes({ quotes }) {
  const { t } = useTranslation();
  if (quotes.length === 0) {
    return null;
  }
  return (
    <div className="case-evaluation-quotes">
      <p className="case-evaluation-label">{t('case_evaluation_case_evidence')}</p>
      {quotes.map((quote, index) => (
        <blockquote className="case-evaluation-quote" key={index}>{quote}</blockquote>
      ))}
    </div>
  );
}

/**
 * The read-only view of the Case Analyst case evaluation (#1605, #844), as
 * the AngularJS `case-evaluation-view`: document `case-evaluation/v1`, the
 * final feedback and the issues worth revising first, then the feedback of
 * each evaluator, criterion by criterion, each evaluator folded.
 */
export default function CaseEvaluationView({ analysis }) {
  const { t } = useTranslation();
  const document = analysis?.document ?? null;
  const view = useMemo(() => buildCaseEvaluationView(document), [document]);

  return (
    <div className="case-evaluation-view">
      <p className="text-body-secondary small">{t('case_evaluation_note')}</p>

      <section className="case-evaluation-section">
        <h4 className="case-evaluation-heading">{t('case_evaluation_summary_title')}</h4>
        {view.summary && <p className="case-evaluation-summary">{view.summary}</p>}

        {view.recommendations.length > 0 && (
          <div>
            <h5 className="case-evaluation-subheading">{t('case_evaluation_recommendations_title')}</h5>
            <ol className="case-evaluation-list">
              {view.recommendations.map((item, index) => (
                <li className="case-evaluation-item" key={index}>
                  <span className="badge text-bg-secondary case-evaluation-priority">
                    {t('case_evaluation_priority', { priority: item.priority })}
                  </span>
                  <p className="case-evaluation-text">{item.recommendation}</p>
                  <Quotes quotes={item.caseEvidence} />
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>

      <section className="case-evaluation-section">
        <h4 className="case-evaluation-heading">{t('case_evaluation_issues_title')}</h4>
        {view.issues.length === 0 ? (
          <p className="text-body-secondary">{t('case_evaluation_no_issues')}</p>
        ) : (
          <ol className="case-evaluation-list">
            {view.issues.map((issue, index) => (
              <li className="card case-evaluation-issue" key={index}>
                <div className="card-body">
                  <span className="badge text-bg-warning case-evaluation-priority">
                    {t('case_evaluation_priority', { priority: issue.priority })}
                  </span>
                  <p className="case-evaluation-issue-title"><strong>{issue.issue}</strong></p>
                  {issue.selectionReason && (
                    <div>
                      <p className="case-evaluation-label">{t('case_evaluation_selection_reason')}</p>
                      <p className="case-evaluation-text">{issue.selectionReason}</p>
                    </div>
                  )}
                  <Quotes quotes={issue.caseEvidence} />
                  {issue.recommendation && (
                    <div>
                      <p className="case-evaluation-label">{t('case_evaluation_recommendation')}</p>
                      <p className="case-evaluation-text">{issue.recommendation}</p>
                    </div>
                  )}
                  {issue.supportedBy.length > 0 && (
                    <p className="text-body-secondary small case-evaluation-sources">
                      {`${t('case_evaluation_supported_by')}: `}
                      {issue.supportedBy.map((source) => labelText(t, source.criterion)).join(', ')}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {view.evaluators.length > 0 && (
        <section className="case-evaluation-section">
          <h4 className="case-evaluation-heading">{t('case_evaluation_criteria_title')}</h4>
          <p className="text-body-secondary small">{t('case_evaluation_criteria_help')}</p>
          {view.evaluators.map((group, index) => (
            <details className="case-evaluation-evaluator" key={`${group.evaluator}-${index}`}>
              <summary className="case-evaluation-evaluator-summary">
                <span className="case-evaluation-evaluator-name">{labelText(t, group.label)}</span>
                <span className="text-body-secondary small">{t(group.countKey, { count: group.results.length })}</span>
              </summary>
              {group.results.map((result, resultIndex) => (
                <div className="case-evaluation-criterion" key={resultIndex}>
                  <h5 className="case-evaluation-subheading">{labelText(t, result.label)}</h5>
                  <p className="case-evaluation-text">{result.feedback}</p>
                  <Quotes quotes={result.evidence} />
                  {result.suggestion && (
                    <div>
                      <p className="case-evaluation-label">{t('case_evaluation_suggestion')}</p>
                      <p className="case-evaluation-text">{result.suggestion}</p>
                    </div>
                  )}
                </div>
              ))}
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
