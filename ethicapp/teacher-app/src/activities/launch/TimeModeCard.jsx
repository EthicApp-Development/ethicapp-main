import { LAUNCH_TIME_MODE_OPTIONS } from '@ethicapp/teacher-helpers/launch-time-mode.js';
import { useTranslation } from '../../i18n/useTranslation.js';

const SUMMARY_ID = 'launch-step-time-summary';

/**
 * The time mode of step 2 (#1581), as the AngularJS step drew it (#1109):
 * shown only for a design with phase durations, with how many phases have
 * one and their planned total, and the three modes, soft preselected.
 *
 * `view` is launchTimeModeView() of launch-time-mode.js.
 */
export default function TimeModeCard({ view, value, onChange, disabled }) {
  const { t } = useTranslation();

  return (
    <fieldset className="launch-wizard-card launch-step-time" aria-describedby={SUMMARY_ID}>
      <legend className="launch-step-time-title">{t('launch_wizard_time_title')}</legend>
      <p className="launch-step-time-summary" id={SUMMARY_ID}>
        {t(view.summary.key, view.summary.params)}
        {view.hasUntimedPhases && ` ${t('launch_wizard_time_untimed_note')}`}
      </p>
      {LAUNCH_TIME_MODE_OPTIONS.map((option) => {
        const id = `launch-step-time-${option.value}`;
        return (
          <div className="form-check launch-step-time-option" key={option.value}>
            <input
              type="radio"
              className="form-check-input"
              id={id}
              name="launchTimeMode"
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              disabled={disabled}
            />
            <label className="form-check-label" htmlFor={id}>
              <span className="launch-step-time-label">{t(option.labelKey)}</span>
              <span className="launch-step-time-help">{t(option.helpKey)}</span>
            </label>
          </div>
        );
      })}
    </fieldset>
  );
}
