import { AI_SERVICES_STATE } from '@ethicapp/teacher-helpers/launch-ai-services.js';
import { useTranslation } from '../../i18n/useTranslation.js';

const TITLE_ID = 'launch-step-ai-title';
const SWITCH_ID = 'launch-step-ai-switch';
const SWITCH_HELP_ID = 'launch-step-ai-switch-help';

function ServiceName({ service, off }) {
  const { t } = useTranslation();

  return (
    <span className="launch-step-service-name">
      <span aria-hidden="true">&#10022;</span>{' '}
      {off && <span className="visually-hidden">{`${t('launch_wizard_ai_turned_off')}: `}</span>}
      {service.name || t('service_summary_unnamed_service')}
    </span>
  );
}

// A service that cannot run: its name, its id when the installation does
// not register it (#1413), or a generic name.
function BlockedServiceName({ service }) {
  const { t } = useTranslation();

  let name;
  if (service.name) {
    name = service.name;
  } else if (service.unlisted) {
    name = (
      <>
        {service.serviceId} <span className="text-body-secondary">({t('external_services_unlisted_note')})</span>
      </>
    );
  } else {
    name = t('service_summary_unnamed_service');
  }
  return (
    <span className="launch-step-service-name">
      <span aria-hidden="true">&#10022;</span> {name}
    </span>
  );
}

function StateLine({ state }) {
  const { t } = useTranslation();
  if (state === AI_SERVICES_STATE.LOADING) {
    return (
      <p className="launch-step-ai-line">
        <i className="fa fa-spinner fa-spin me-1" aria-hidden="true" />
        {t('launch_wizard_ai_checking')}
      </p>
    );
  }
  if (state === AI_SERVICES_STATE.FAILED) {
    return <p className="launch-step-ai-line">{t('launch_wizard_ai_check_failed')}</p>;
  }
  if (state === AI_SERVICES_STATE.NONE) {
    return <p className="launch-step-ai-line">{t('launch_wizard_ai_none')}</p>;
  }
  return null;
}

/**
 * The AI services card of step 2 (#1581), as the AngularJS step drew it
 * (#972, #970): with services that can run, the switch that turns them off
 * for this activity; the services by phase; and the "not available" notice
 * for those that cannot run.
 *
 * `view` is launchAiServicesView() of launch-ai-services.js.
 */
export default function AiServicesCard({ view, enabled, onToggle, disabled }) {
  const { t } = useTranslation();
  const off = view.state === AI_SERVICES_STATE.OFF;

  return (
    <section className="launch-wizard-card launch-step-ai" aria-labelledby={TITLE_ID}>
      {view.hasSwitch ? (
        <div className="form-check form-switch launch-step-switch-row">
          <input
            type="checkbox"
            role="switch"
            className="form-check-input launch-step-switch"
            id={SWITCH_ID}
            aria-describedby={SWITCH_HELP_ID}
            checked={enabled}
            onChange={(event) => onToggle(event.target.checked)}
            disabled={disabled}
          />
          <span>
            <label htmlFor={SWITCH_ID} className="form-check-label launch-step-ai-title" id={TITLE_ID}>
              {t('launch_wizard_ai_switch')}
            </label>
            <span className="launch-step-ai-help" id={SWITCH_HELP_ID}>
              {t(enabled ? 'launch_wizard_ai_switch_on_help' : 'launch_wizard_ai_switch_off_help')}
            </span>
          </span>
        </div>
      ) : (
        <h3 className="launch-step-ai-title" id={TITLE_ID}>{t('launch_wizard_ai_title')}</h3>
      )}

      <StateLine state={view.state} />

      {view.runnable.length > 0 && (
        <ul className={`launch-step-services${off ? ' is-off' : ''}`}>
          {view.runnable.map((service, index) => (
            <li className="launch-step-service" key={`${service.phaseNumber}-${service.serviceId}-${index}`}>
              <strong className="launch-step-service-phase">{t('launch_wizard_phase_label', { number: service.phaseNumber })}</strong>
              <ServiceName service={service} off={off} />
              {!off && (
                <span className="launch-step-service-state is-available">
                  <span aria-hidden="true">&#9679;</span> {t('launch_wizard_ai_available')}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {off && <p className="alert alert-warning launch-step-ai-note">{t('launch_wizard_ai_off_note')}</p>}

      {view.blocked.length > 0 && (
        <div>
          <div className="alert alert-warning launch-step-ai-note" role="status">
            <p className="launch-step-ai-note-text">
              <i className="fa fa-exclamation-triangle me-1" aria-hidden="true" />
              {t('activity_services_not_running_text')}
            </p>
            <p className="launch-step-ai-note-text">{t('launch_wizard_ai_unavailable_contact')}</p>
            {view.hasUnlistedBlocked && <p className="launch-step-ai-note-text">{t('launch_wizard_ai_unlisted_remove')}</p>}
          </div>
          <ul className="launch-step-services is-unavailable">
            {view.blocked.map((service, index) => (
              <li className="launch-step-service" key={`${service.phaseNumber}-${service.serviceId}-${index}`}>
                <strong className="launch-step-service-phase">{t('launch_wizard_phase_label', { number: service.phaseNumber })}</strong>
                <BlockedServiceName service={service} />
                <span className="launch-step-service-state is-unavailable">
                  <span aria-hidden="true">&#9675;</span> {t('launch_wizard_ai_unavailable')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
