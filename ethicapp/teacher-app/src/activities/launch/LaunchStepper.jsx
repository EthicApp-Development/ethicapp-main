import { useTranslation } from '../../i18n/useTranslation.js';
import { CHOOSE_STEP, LAUNCH_STEP } from './launchSteps.js';

function StepText({ name, hint }) {
  return (
    <span className="launch-wizard-step-text">
      <span className="launch-wizard-step-name">{name}</span>
      <span className="launch-wizard-step-hint">{hint}</span>
    </span>
  );
}

/**
 * The wizard's two steps (#1581), as the AngularJS stepper: step 1, done in
 * step 2, is a button back to it, with the chosen design's title.
 */
export default function LaunchStepper({ step, chosenTitle, usesAiServices, onChooseStep }) {
  const { t } = useTranslation();
  const chooseName = t('launch_wizard_step_choose');

  return (
    <nav className="launch-wizard-stepper" aria-label={t('launch_wizard_steps_label')}>
      <ol className="launch-wizard-steps">
        <li
          className={`launch-wizard-step ${step === CHOOSE_STEP ? 'is-current' : 'is-done'}`}
          aria-current={step === CHOOSE_STEP ? 'step' : undefined}
        >
          {step === LAUNCH_STEP ? (
            <button type="button" className="launch-wizard-step-body" onClick={onChooseStep}>
              <span className="launch-wizard-step-number" aria-hidden="true"><i className="fa fa-check" /></span>
              <StepText name={chooseName} hint={chosenTitle} />
            </button>
          ) : (
            <span className="launch-wizard-step-body">
              <span className="launch-wizard-step-number" aria-hidden="true">1</span>
              <StepText name={chooseName} hint={t('launch_wizard_step_choose_hint')} />
            </span>
          )}
        </li>
        <li className="launch-wizard-step-line" aria-hidden="true" />
        <li
          className={`launch-wizard-step${step === LAUNCH_STEP ? ' is-current' : ''}`}
          aria-current={step === LAUNCH_STEP ? 'step' : undefined}
        >
          <span className="launch-wizard-step-body">
            <span className="launch-wizard-step-number" aria-hidden="true">2</span>
            <StepText
              name={t('launch_wizard_step_identify')}
              hint={t(usesAiServices ? 'launch_wizard_step_identify_hint' : 'launch_wizard_step_identify_hint_no_ai')}
            />
          </span>
        </li>
      </ol>
    </nav>
  );
}
