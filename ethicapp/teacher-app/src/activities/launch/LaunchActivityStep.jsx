import { useEffect } from 'react';
import { normalizeActivityDescription } from '@ethicapp/common/activity-description.js';
import { activityTitleParts } from '@ethicapp/teacher-helpers/activity-title.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import AiServicesCard from './AiServicesCard.jsx';
import TimeModeCard from './TimeModeCard.jsx';
import { useLaunchStep } from './useLaunchStep.js';

const DESCRIPTION_INPUT_ID = 'activity-description-input';
const DESCRIPTION_HELP_ID = 'activity-description-help';
const PREVIOUS_LABEL_ID = 'launch-step-previous-label';

function ChosenDesignCard({ preview, onBack, disabled }) {
  const { t } = useTranslation();

  return (
    <div className="launch-wizard-card launch-wizard-chosen">
      <div className="launch-wizard-chosen-text">
        <p className="launch-wizard-card-label">{t('launch_wizard_chosen_design')}</p>
        <p className="launch-wizard-chosen-title">{preview.title}</p>
        <p className="launch-wizard-chosen-meta">
          {t(preview.phaseCountKey, { count: preview.phaseCount })}
          {preview.associatedCase && ` · ${t('launch_wizard_case_label')} ${preview.associatedCase.title}`}
        </p>
      </div>
      <button type="button" className="btn btn-link launch-step-change" onClick={onBack} disabled={disabled}>
        <i className="fa fa-arrow-left me-1" aria-hidden="true" />
        {t('launch_wizard_change_design')}
      </button>
    </div>
  );
}

function DescriptionCard({ description, onDescriptionChange, previousDescriptions, onUseDescription, disabled }) {
  const { t } = useTranslation();
  const current = normalizeActivityDescription(description);

  // The step opens with the description field focused.
  useEffect(() => {
    document.getElementById(DESCRIPTION_INPUT_ID)?.focus?.({ preventScroll: true });
  }, []);

  return (
    <div className="launch-wizard-card">
      <label htmlFor={DESCRIPTION_INPUT_ID} className="form-label">
        {t('launch_activity_description_label')} <span className="launch-wizard-required" aria-hidden="true">*</span>
      </label>
      <input
        id={DESCRIPTION_INPUT_ID}
        type="text"
        className="form-control"
        required
        autoComplete="off"
        aria-describedby={DESCRIPTION_HELP_ID}
        placeholder={t('launch_activity_description_placeholder')}
        value={description}
        onChange={(event) => onDescriptionChange(event.target.value)}
      />
      <p id={DESCRIPTION_HELP_ID} className="form-text mb-0">{t('launch_activity_description_help')}</p>
      {previousDescriptions.length > 0 && (
        <div className="launch-step-previous">
          <span className="launch-step-previous-label" id={PREVIOUS_LABEL_ID}>{t('launch_wizard_used_before')}</span>
          <ul className="launch-step-previous-list" aria-labelledby={PREVIOUS_LABEL_ID}>
            {previousDescriptions.map((text) => (
              <li key={text}>
                <button
                  type="button"
                  className={`launch-step-chip${current === text ? ' is-current' : ''}`}
                  onClick={() => onUseDescription(text)}
                  disabled={disabled}
                >
                  {text}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// The activity card as Activities and the dashboard will show it (#973).
function ActivityCardPreview({ title, description }) {
  const { t } = useTranslation();
  const parts = activityTitleParts({ name: title, description });

  return (
    <aside className="launch-wizard-card launch-step-look" aria-labelledby="launch-step-look-title">
      <h3 className="launch-step-look-title" id="launch-step-look-title">{t('launch_wizard_card_preview_title')}</h3>
      <div className="launch-step-activity-card">
        <div className="launch-step-activity-card-heading">
          <span className="launch-step-activity-card-name">{parts.name}</span>
          {parts.description ? (
            <span>{parts.name && ' · '}{parts.description}</span>
          ) : (
            <span className="launch-step-activity-card-placeholder">{` · ${t('launch_wizard_card_preview_no_description')}`}</span>
          )}
        </div>
        <div className="launch-step-activity-card-body">
          <span aria-hidden="true">&#9679;</span> {`${t('initiated')} · ${t('launch_wizard_card_preview_today')}`}
        </div>
      </div>
      <p className="launch-step-lock">
        <i className="fa fa-lock me-1" aria-hidden="true" />
        {t('launch_wizard_lock_note')}
      </p>
    </aside>
  );
}

/**
 * Step 2 (#1581): identify the activity and launch it, as the AngularJS
 * `launch-activity-step` component (#972). It names the chosen design, asks
 * for the required description with the teacher's earlier ones as chips,
 * shows the AI services card for a design that uses them and the time mode
 * for one with phase durations, previews the activity card, and launches
 * from its action bar, where a failure says why.
 *
 * The wizard owns the description, so "Change design" and Back keep it.
 * `design` is the chosen design as GET /designs lists it, `preview` its
 * designPreview().
 */
export default function LaunchActivityStep({
  design,
  preview,
  description,
  onDescriptionChange,
  previousDescriptions,
  serviceName,
  listingSettled,
  apis,
  onBack,
  onLaunched
}) {
  const { t } = useTranslation();
  const step = useLaunchStep({ design, preview, description, serviceName, listingSettled, apis, onLaunched });
  const showsAiServices = preview.usesAiServices === true;

  const back = () => {
    if (!step.launching) {
      onBack();
    }
  };
  const pickDescription = (text) => {
    onDescriptionChange(text);
    step.clearError();
  };
  const submit = (event) => {
    event.preventDefault();
    step.launch();
  };

  return (
    <form className="launch-step" onSubmit={submit} noValidate>
      <div className="launch-step-main">
        <ChosenDesignCard preview={preview} onBack={back} disabled={step.launching} />
        <DescriptionCard
          description={description}
          onDescriptionChange={onDescriptionChange}
          previousDescriptions={previousDescriptions}
          onUseDescription={pickDescription}
          disabled={step.launching}
        />
        {showsAiServices && (
          <AiServicesCard
            view={step.aiServices}
            enabled={step.aiServicesEnabled}
            onToggle={step.setAiServicesEnabled}
            disabled={step.launching}
          />
        )}
        {step.timeModeView.shown && (
          <TimeModeCard
            view={step.timeModeView}
            value={step.timeMode}
            onChange={step.setTimeMode}
            disabled={step.launching}
          />
        )}
      </div>

      <ActivityCardPreview title={preview.title} description={description} />

      <div className="launch-wizard-actions">
        <button type="button" className="btn btn-outline-secondary launch-wizard-action" onClick={back} disabled={step.launching}>
          <i className="fa fa-arrow-left me-1" aria-hidden="true" />
          {t('launch_wizard_back')}
        </button>
        <p className="launch-wizard-actions-summary" aria-live="polite">
          {step.error ? (
            <span className="launch-wizard-actions-error" role="alert">
              <i className="fa fa-exclamation-circle me-1" aria-hidden="true" />
              {/* faulty_design, or a launch_wizard_error_* key of launchErrorKey */}
              {t(step.error)}
            </span>
          ) : (
            <span>
              {showsAiServices && `${t(step.aiServices.summary.key, step.aiServices.summary.params)} · `}
              <strong>{preview.title}</strong>
            </span>
          )}
        </p>
        <button type="submit" className="btn btn-primary launch-wizard-action" disabled={!step.canLaunch}>
          {step.launching ? (
            <><i className="fa fa-spinner fa-spin me-1" aria-hidden="true" />{t('preparing_dashboard')}</>
          ) : (
            <><i className="fa fa-rocket me-1" aria-hidden="true" />{t('launch_wizard_launch')}</>
          )}
        </button>
      </div>
    </form>
  );
}
