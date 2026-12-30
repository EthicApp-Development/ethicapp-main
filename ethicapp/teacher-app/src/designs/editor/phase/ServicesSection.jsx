import { useId } from 'react';
import { normalizeExternalServicesConfig } from '@ethicapp/teacher-helpers/phase-external-services.js';
import {
  removeExternalService,
  showsExternalServicesSection,
  unlistedServiceIds
} from '@ethicapp/teacher-helpers/unlisted-external-services.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import ContextItemsPicker from './ContextItemsPicker.jsx';
import { CATALOG_STATUS, serviceDescription, serviceLabel } from './phaseServices.js';
import ServiceSettingsForm from './ServiceSettingsForm.jsx';
import SettingSwitch from './SettingSwitch.jsx';

function enabledIdsOf(phase) {
  const ids = phase?.externalServices?.enabledServiceIds;
  return Array.isArray(ids) ? ids : [];
}

/** Turns a listed service on or off, keeping its settings (helpers/phase-external-services.js). */
function setServiceEnabled(store, phase, serviceId, enabled) {
  store.editPhase(phase.key, (copy) => {
    const { enabledServiceIds } = normalizeExternalServicesConfig(copy);
    const index = enabledServiceIds.indexOf(serviceId);
    if (enabled && index === -1) {
      enabledServiceIds.push(serviceId);
    }
    if (!enabled && index !== -1) {
      enabledServiceIds.splice(index, 1);
    }
  }, { path: ['externalServices', 'enabledServiceIds'] });
}

function CaseInputNotices({ notices }) {
  const { t } = useTranslation();
  if (!notices || notices.length === 0) {
    return null;
  }
  return (
    <ul className="list-unstyled small mb-0 mt-2 service-case-inputs" role="status">
      {notices.map((input) => (
        <li key={input.key} className={input.ready ? 'text-body-secondary' : 'text-danger'} data-testid="service-case-input">
          <i
            className={`fa-solid ${input.ready ? 'fa-check text-success' : 'fa-triangle-exclamation'} me-1`}
            aria-hidden="true"
          />
          {`${t('design_case_input_needs')} `}
          <strong>{input.analysisLabel}</strong>
          {`. ${t(input.messageKey)}`}
        </li>
      ))}
    </ul>
  );
}

function ServiceOption({ store, state, phase, service, notices }) {
  const { t, locale } = useTranslation();
  const baseId = useId();
  const enabled = enabledIdsOf(phase).includes(service.id);
  const description = serviceDescription(service, locale);
  const usesLlm = service?.descriptor?.usesLlm === true;
  const describedBy = [description ? `${baseId}-description` : '', usesLlm ? `${baseId}-llm` : '']
    .filter(Boolean).join(' ') || undefined;

  return (
    <div className={`design-editor-service${enabled ? ' is-enabled' : ''}`} data-service-id={service.id}>
      <SettingSwitch
        id={`${baseId}-switch`}
        className="mb-1"
        label={<strong>{serviceLabel(service, locale)}</strong>}
        checked={enabled}
        disabled={state.readOnly}
        describedBy={describedBy}
        onChange={(checked) => setServiceEnabled(store, phase, service.id, checked)}
      />
      {description && <p className="form-text mt-0 mb-1" id={`${baseId}-description`}>{description}</p>}
      {usesLlm && <p className="form-text mt-0 mb-1" id={`${baseId}-llm`}>{t('external_services_llm_notice')}</p>}
      {enabled && service.descriptor && (
        <ServiceSettingsForm store={store} state={state} phase={phase} serviceId={service.id} />
      )}
      {enabled && <CaseInputNotices notices={notices} />}
    </div>
  );
}

function UnlistedService({ store, state, phase, serviceId }) {
  const { t } = useTranslation();
  const baseId = useId();
  return (
    <div className="design-editor-service is-enabled external-service-unlisted" data-testid="unlisted-external-service">
      <SettingSwitch
        id={`${baseId}-switch`}
        className="mb-1"
        label={(
          <>
            <strong>{serviceId}</strong>
            <span className="text-body-secondary">{` (${t('external_services_unlisted_note')})`}</span>
          </>
        )}
        checked
        disabled={state.readOnly}
        describedBy={`${baseId}-help`}
        onChange={() => store.editPhase(
          phase.key,
          (copy) => removeExternalService(copy, serviceId),
          { path: ['externalServices', 'enabledServiceIds'] }
        )}
      />
      <p className="form-text mt-0 mb-0" id={`${baseId}-help`}>{t('external_services_unlisted_help')}</p>
    </div>
  );
}

/**
 * "Servicios de IA" in the "Fase" tab (#1557, frame B), as the AngularJS
 * editor shows them: the services usable now that work on responses or
 * chats, each with its switch, its description, the LLM notice, its settings
 * (ServiceSettingsForm) and the case analyses it needs (#1220); then the
 * services the phase enables that this installation does not register
 * (#1413), labeled by id, which turning off removes with their settings; then
 * the questions the agents receive, once a listed service is on. A
 * registered service that is not usable now is neither shown nor dropped
 * (#1458): saving keeps it with its settings.
 *
 * Props: `{ store, state, phase, catalog, caseInputsOf }`: `catalog` from
 * useServiceCatalog, `caseInputsOf(phaseKey)` from useCaseInputs.
 */
export default function ServicesSection({ store, state, phase, catalog, caseInputsOf }) {
  const { t } = useTranslation();
  const baseId = useId();
  const { services, registeredIds, status } = catalog;
  const unlisted = unlistedServiceIds(phase, registeredIds);
  const enabledIds = enabledIdsOf(phase);
  const enablesListed = services.some((service) => enabledIds.includes(service.id));
  const notices = caseInputsOf(phase.key);

  if (status === CATALOG_STATUS.LOADING) {
    return (
      <section className="design-editor-settings-group" aria-labelledby={`${baseId}-title`}>
        <h3 className="h6" id={`${baseId}-title`}>{t('design_editor_summary_services')}</h3>
        <p className="form-text" role="status">{t('design_editor_phase_services_loading')}</p>
      </section>
    );
  }
  const failed = status === CATALOG_STATUS.FAILED;
  if (!failed && !showsExternalServicesSection(phase, services, registeredIds)) {
    return null;
  }

  return (
    <section className="design-editor-settings-group" aria-labelledby={`${baseId}-title`}>
      <h3 className="h6 d-flex align-items-baseline" id={`${baseId}-title`}>
        {t('design_editor_summary_services')}
        {services.length > 0 && (
          <span className="ms-auto small text-body-secondary fw-normal">
            {services.length === 1
              ? t('design_editor_phase_services_available_one')
              : t('design_editor_phase_services_available', { count: services.length })}
          </span>
        )}
      </h3>
      <p className="form-text mt-0">{t('external_services_phase_help')}</p>
      {failed && (
        <p className="form-text text-warning-emphasis" role="status">{t('design_editor_phase_services_failed')}</p>
      )}
      {services.map((service) => (
        <ServiceOption
          key={service.id}
          store={store}
          state={state}
          phase={phase}
          service={service}
          notices={notices[service.id]}
        />
      ))}
      {unlisted.map((serviceId) => (
        <UnlistedService key={serviceId} store={store} state={state} phase={phase} serviceId={serviceId} />
      ))}
      {enablesListed && <ContextItemsPicker store={store} state={state} phase={phase} />}
    </section>
  );
}
