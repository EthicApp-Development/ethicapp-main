import { useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { SERVICE_STATUS } from './phaseServices.js';

function SettingNotice({ row }) {
  const { t } = useTranslation();
  const { notice } = row;
  let detail = '';
  if (notice.kind === 'retired_value') {
    detail = notice.defaultText ? `: ${notice.defaultText}` : '.';
  } else if (notice.kind === 'no_longer_valid') {
    detail = ` ${t(`service_setting_error_${notice.reason}`, row.errorParams)}`;
  }

  return (
    <div className="form-text service-configuration-lifecycle">
      <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />
      {` ${t(`service_setting_notice_${notice.kind}`)}${detail}`}
    </div>
  );
}

function RawSettings({ service, withId }) {
  const { t } = useTranslation();
  const settings = service.status === SERVICE_STATUS.READY ? service.retiredFields : service.storedRows;

  return (
    <ul className="list-unstyled phase-external-service-raw">
      {withId && (
        <li>{`${t('service_summary_service_id')}: `}<code>{service.id}</code></li>
      )}
      {settings.map((setting) => (
        <li key={setting.key}><code>{setting.key}</code>{`: ${setting.text}`}</li>
      ))}
    </ul>
  );
}

// What "Show details" opens: the language model notice, then the settings
// with their labels, or the stored values when the service cannot label them.
function ServiceDetails({ service }) {
  const { t } = useTranslation();

  return (
    <div className="phase-external-service-details">
      {service.usesLlm && <p className="form-text external-service-llm-notice">{t('external_services_llm_notice')}</p>}
      {service.status === SERVICE_STATUS.READY ? (
        <>
          {service.stale && <p className="form-text">{t('service_settings_stale')}</p>}
          <ul className="phase-external-service-settings">
            {service.rows.map((row) => (
              <li key={row.key}>
                <strong>{`${row.label}:`}</strong>
                {' '}
                {row.booleanValue !== null ? t(row.booleanValue ? 'yes_label' : 'no_label') : row.text}
                {row.isDefault && <span className="text-body-secondary">{` (${t('service_summary_default_value')})`}</span>}
                {row.notice && <SettingNotice row={row} />}
              </li>
            ))}
          </ul>
          {service.retiredFields.length > 0 && (
            <div className="service-configuration-retired">
              <p className="form-text">
                <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />
                {' '}
                <strong>{t('service_settings_retired_title')}</strong>
                {` ${t('service_settings_retired_help')}`}
              </p>
              <RawSettings service={service} />
            </div>
          )}
        </>
      ) : (
        service.hasDetails && <RawSettings service={service} withId={!service.name} />
      )}
    </div>
  );
}

function ServiceLine({ service, expandReady }) {
  const { t } = useTranslation();
  const ready = service.status === SERVICE_STATUS.READY;
  const [open, setOpen] = useState(expandReady && ready);
  const hasDetails = ready || service.usesLlm || service.hasDetails;
  const name = service.name || t(service.status === SERVICE_STATUS.NOT_AVAILABLE
    ? 'service_summary_unavailable_service_name'
    : 'service_summary_unnamed_service');
  const unavailable = service.status === SERVICE_STATUS.UNAVAILABLE || service.status === SERVICE_STATUS.NOT_AVAILABLE;

  return (
    <li className="phase-external-service">
      <p className="phase-external-service-name">
        <strong>{name}</strong>
        {service.summaryLine && <span className="phase-external-service-digest">{` · ${service.summaryLine}`}</span>}
        {hasDetails && (
          <button
            type="button"
            className="btn btn-link btn-sm phase-external-service-details-toggle"
            aria-expanded={open ? 'true' : 'false'}
            onClick={() => setOpen((value) => !value)}
          >
            {t(open ? 'service_summary_hide_details' : 'service_summary_show_details')}
          </button>
        )}
      </p>
      {unavailable && (
        <p className="form-text service-configuration-lifecycle" role="status">
          <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />
          {` ${t(service.status === SERVICE_STATUS.UNAVAILABLE ? 'service_summary_unavailable' : 'service_summary_not_available')}`}
        </p>
      )}
      {!ready && service.status !== SERVICE_STATUS.NO_SETTINGS && service.storedRows.length === 0 && (
        <p className="form-text">{t('service_summary_uses_defaults')}</p>
      )}
      {open && <ServiceDetails service={service} />}
    </li>
  );
}

/**
 * A phase's AI services, one line per service with its details on demand,
 * as the AngularJS phase-external-services-summary in its compact form.
 * With `expandReady`, the design viewer's form (#1554): the settings of a
 * service that describes them start open, as the AngularJS design view
 * shows them.
 */
export default function PhaseServiceList({ services, loading, expandReady = false }) {
  const { t } = useTranslation();

  if (loading && services.length === 0) {
    return <p className="form-text">{t('service_settings_loading')}</p>;
  }
  return (
    <ul className="phase-external-services-summary list-unstyled">
      {services.map((service) => <ServiceLine key={service.id} service={service} expandReady={expandReady} />)}
    </ul>
  );
}
