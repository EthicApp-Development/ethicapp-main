import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * The phase's tutor questions that the tutor evaluates in the basic mode
 * (#865, #870), as the AngularJS tutor-mode-warnings: a neutral note for the
 * sessions whose phase chose it, and a warning, with the reasons, for those
 * that fell back to it. `notices` is useTutorModeNotices's.
 */
export default function TutorModeNotices({ notices }) {
  const { t } = useTranslation();
  const { warnings, basicSelected } = notices;

  return (
    <>
      {basicSelected.length > 0 && (
        <p
          className="alert alert-info tutor-mode-basic-selected"
          role="status"
          data-testid="tutor-mode-basic-selected"
          data-tutor-mode-reason="basic-selected"
          data-question-keys={basicSelected.map((session) => session.questionKey).join(' ')}
        >
          <i className="fa-solid fa-circle-info" aria-hidden="true" />
          {` ${t('tutor_mode_activity_basic_selected')}`}
        </p>
      )}
      {warnings.length > 0 && (
        <div className="alert alert-warning tutor-mode-warnings" role="status" data-testid="tutor-mode-warnings">
          <p>
            <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />
            {' '}
            <strong>{t('tutor_mode_activity_warning_title')}</strong>
          </p>
          <ul className="list-unstyled mb-0">
            {warnings.map((warning) => (
              <li
                key={warning.questionKey}
                data-testid="tutor-mode-warning"
                data-question-key={warning.questionKey}
                data-tutor-mode-reason={warning.reason ?? ''}
              >
                {warning.questionNumber
                  ? t('tutor_mode_activity_question_basic', { number: warning.questionNumber })
                  : t('tutor_mode_activity_phase_basic')}
                {` ${t(warning.reasonKey)}`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
