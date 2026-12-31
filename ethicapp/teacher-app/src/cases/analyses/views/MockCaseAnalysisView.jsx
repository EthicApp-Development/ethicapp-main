import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * The view of the development analysis `mock-case-analysis` (#1605), as the
 * AngularJS `mock-case-analysis-view`: document `mock-case-analysis/v1`, the
 * case text's word and character counts and its beginning.
 */
export default function MockCaseAnalysisView({ analysis }) {
  const { t } = useTranslation();
  const document = analysis?.document && typeof analysis.document === 'object' ? analysis.document : {};

  return (
    <div className="mock-case-analysis-view">
      <p className="text-body-secondary small">{t('case_analysis_mock_note')}</p>
      <dl className="case-analysis-fields">
        <div className="case-analysis-field">
          <dt>{t('case_analysis_mock_word_count')}</dt>
          <dd>{document.wordCount}</dd>
        </div>
        <div className="case-analysis-field">
          <dt>{t('case_analysis_mock_character_count')}</dt>
          <dd>{document.characterCount}</dd>
        </div>
      </dl>
      <h4 className="mock-case-analysis-excerpt-title">{t('case_analysis_mock_excerpt')}</h4>
      <blockquote className="mock-case-analysis-excerpt">{document.excerpt}</blockquote>
    </div>
  );
}
