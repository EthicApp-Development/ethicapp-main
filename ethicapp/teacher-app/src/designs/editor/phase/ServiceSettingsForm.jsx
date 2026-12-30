import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { normalizeExternalServicesConfig } from '@ethicapp/teacher-helpers/phase-external-services.js';
import {
  advancedNeedsAttention,
  buildFieldSections,
  configurationErrors,
  controlKind,
  defaultText,
  enumOptions,
  errorParameters,
  readControlValue,
  setConfigurationValue,
  settingNotices
} from '@ethicapp/teacher-helpers/service-configuration-form.js';
import { isUnset } from '@ethicapp/common/service-configuration-rules.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { useProblemTarget } from '../problems/problemsContext.js';
import { phaseTarget } from '../problems/problemTargets.js';
import { usePhaseServices } from './phaseServices.js';
import { useTypingProblem } from './useTypingProblem.js';

/** The form's states, as the AngularJS form's. */
const FORM_STATUS = Object.freeze({ LOADING: 'loading', READY: 'ready', UNAVAILABLE: 'unavailable', NONE: 'none' });


// Where "Ir" goes in the form (#1559): its first field marked invalid, else
// its first field; nothing until the form has loaded.
function formFocusTarget(form) {
  if (!form) {
    return null;
  }
  return form.querySelector('.is-invalid, [aria-invalid="true"]')
    ?? form.querySelector('input, select, textarea');
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function configurationOf(phase, serviceId) {
  const entry = phase?.externalServices?.configurations?.[serviceId];
  return isPlainObject(entry) ? entry : {};
}

// What a control shows for a stored value. A number input only takes
// numbers; anything else shows empty and is reported as invalid.
function controlText(kind, value) {
  if (kind === 'number') {
    return typeof value === 'number' ? String(value) : '';
  }
  return typeof value === 'string' ? value : '';
}

// Reads the instance configuration in `locale` each time the form opens, as
// the AngularJS editor always asks again.
function useInstanceConfiguration(serviceId, locale) {
  const { externalServices } = usePhaseServices();
  const [loaded, setLoaded] = useState({ key: null, status: FORM_STATUS.LOADING, fields: [], stale: false });
  const key = `${locale}|${serviceId}`;

  useEffect(() => {
    let active = true;
    externalServices.instanceConfiguration(serviceId, { locale })
      .then((result) => (result?.available
        ? {
          status: FORM_STATUS.READY,
          fields: Array.isArray(result.fields) ? result.fields : [],
          stale: result.stale === true
        }
        : { status: FORM_STATUS.UNAVAILABLE, fields: [], stale: false }))
      // 404: the service is unknown, disabled, or declares no descriptor.
      .catch((error) => ({
        status: error?.status === 404 ? FORM_STATUS.NONE : FORM_STATUS.UNAVAILABLE,
        fields: [],
        stale: false
      }))
      .then((next) => {
        if (active) {
          setLoaded({ key, ...next });
        }
      });
    return () => {
      active = false;
    };
  }, [externalServices, serviceId, locale, key]);

  return loaded.key === key ? loaded : { key, status: FORM_STATUS.LOADING, fields: [], stale: false };
}

/**
 * One AI service's settings in one phase (#1557, epic #1505), the port of the
 * AngularJS `service-configuration-form` (#732): built from the service's
 * capability descriptor (GET /external-services/:id/instance-configuration),
 * in the page's language, and stored in
 * `phase.externalServices.configurations[serviceId]` (#729) with the helpers
 * of service-configuration-form.js, on the rules the server's validator also
 * uses (common/modules/configuration-conditions.js,
 * service-configuration-rules.js):
 *
 * - only values the teacher sets are stored; "Usar valor predeterminado"
 *   removes one, and a service left without values loses its entry;
 * - a field whose `applies_when` does not hold is hidden and keeps its value
 *   (#1234); deprecated fields show only while they hold a value (#733);
 * - the advanced group comes last, collapsed unless one of its fields needs
 *   attention (#1214);
 * - an error the stored design already had is not one (#731), and any other
 *   holds saving (`save_design_invalid_service_settings`);
 * - stored values the descriptor no longer knows are listed, to remove.
 *
 * "Ir" on the problem of a service's settings goes to the form's first
 * invalid field (problems/, #1559).
 *
 * Props: `{ store, state, phase, serviceId }`.
 */
export default function ServiceSettingsForm({ store, state, phase, serviceId }) {
  const { t, locale } = useTranslation();
  const idPrefix = useId();
  const { readOnly } = state;
  const { status, fields, stale } = useInstanceConfiguration(serviceId, locale);
  const [drafts, setDrafts] = useState({});
  // null: the advanced options follow whether they need attention.
  const [advancedChoice, setAdvancedChoice] = useState(null);

  const configuration = configurationOf(phase, serviceId);
  const storedDocument = state.history?.saved?.snapshot?.document ?? null;
  const storedConfigurations = (storedDocument?.phases ?? [])
    .map((stored) => stored?.externalServices?.configurations?.[serviceId])
    .filter(isPlainObject);

  const ready = status === FORM_STATUS.READY;
  const sections = ready ? buildFieldSections(fields, configuration) : [];
  const errors = ready ? configurationErrors(fields, configuration, storedConfigurations) : {};
  const notices = ready ? settingNotices(fields, configuration) : { byField: {}, retiredFields: [] };
  const errorCount = Object.keys(errors).length;
  useTypingProblem(store, `${phase.key}:service:${serviceId}`,
    errorCount > 0 ? { messageKey: 'save_design_invalid_service_settings' } : null);
  const advancedOpen = advancedChoice ?? advancedNeedsAttention(sections, errors, notices);
  const formRef = useRef(null);
  const focusTarget = useMemo(() => ({
    get current() {
      return formFocusTarget(formRef.current);
    }
  }), []);
  useProblemTarget(phaseTarget(phase.key, `externalServices/configurations/${serviceId}`), focusTarget);

  const valuePath = (fieldKey) => ['phases', phase.key, 'externalServices', 'configurations', serviceId, fieldKey];

  // Stores `value` for the field, or removes it when unset, as
  // setConfigurationValue does: a service left without values loses its entry.
  function saveValue(field, value, { typing = false } = {}) {
    if (!isUnset(value) && typing && isPlainObject(phase.externalServices?.configurations?.[serviceId])) {
      store.setField(valuePath(field.key), value, { typing: true });
      return;
    }
    store.editPhase(phase.key, (copy) => {
      setConfigurationValue(normalizeExternalServicesConfig(copy).configurations, serviceId, field.key, value);
    }, { path: ['externalServices', 'configurations', serviceId, field.key] });
  }

  function typeInto(field, raw) {
    const value = readControlValue(field, raw);
    setDrafts((current) => ({ ...current, [field.key]: { text: raw, forValue: value } }));
    saveValue(field, value, { typing: true });
  }

  function shownText(field) {
    const value = configuration[field.key];
    const draft = drafts[field.key];
    return draft && Object.is(draft.forValue, isUnset(value) ? undefined : value)
      ? draft.text
      : controlText(controlKind(field), value);
  }

  const reset = (field) => {
    setDrafts((current) => ({ ...current, [field.key]: undefined }));
    saveValue(field, undefined);
  };

  const applyReplacement = (field, replacement) => {
    saveValue(field, replacement.kind === 'value' ? replacement.value : undefined);
  };

  const removeRetired = (key) => store.editPhase(phase.key, (copy) => {
    setConfigurationValue(normalizeExternalServicesConfig(copy).configurations, serviceId, key, undefined);
  }, { path: ['externalServices', 'configurations', serviceId, key] });

  if (status === FORM_STATUS.LOADING) {
    return <p className="form-text">{t('service_settings_loading')}</p>;
  }
  if (status === FORM_STATUS.NONE) {
    return <p className="form-text">{t('service_settings_none')}</p>;
  }
  if (status === FORM_STATUS.UNAVAILABLE) {
    const storedEntries = Object.entries(configuration);
    return (
      <div className="alert alert-warning py-2 small service-configuration-notice" role="status">
        {t('service_settings_unavailable')}
        {storedEntries.length > 0 && (
          <ul className="list-unstyled mb-0 mt-1">
            {storedEntries.map(([key, value]) => (
              <li key={key}><code>{key}</code>{`: ${JSON.stringify(value)}`}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  const fieldId = (field) => `${idPrefix}-${field.key}`;

  function renderControl(field) {
    const kind = controlKind(field);
    const id = fieldId(field);
    const value = configuration[field.key];
    const error = errors[field.key];
    const describedBy = error ? `${id}-error` : undefined;
    const invalidClass = error ? ' is-invalid' : '';
    const placeholder = defaultText(field) ? `${t('service_settings_default')}: ${defaultText(field)}` : '';

    switch (kind) {
      case 'select': {
        const options = enumOptions(field, value, (retired) => `${retired} (${t('service_setting_retired_option')})`);
        return (
          <select
            id={id}
            className={`form-select form-select-sm${invalidClass}`}
            value={isUnset(value) ? '' : String(value)}
            disabled={readOnly}
            aria-describedby={describedBy}
            onChange={(event) => {
              const option = options.find((entry) => String(entry.value) === event.target.value);
              saveValue(field, readControlValue(field, option ? option.value : event.target.value));
            }}
          >
            <option value="">{`${t('service_settings_default')} (${defaultText(field)})`}</option>
            {options.map((option) => (
              <option key={String(option.value)} value={String(option.value)}>{option.label}</option>
            ))}
          </select>
        );
      }
      case 'checkbox':
        return (
          <div className="form-check">
            <input
              id={id}
              type="checkbox"
              className={`form-check-input${invalidClass}`}
              checked={typeof value === 'boolean' ? value : field.default === true}
              disabled={readOnly}
              aria-describedby={describedBy}
              onChange={(event) => saveValue(field, event.target.checked)}
            />
            <label className="form-check-label" htmlFor={id}>{field.label}</label>
          </div>
        );
      case 'textarea':
        return (
          <textarea
            id={id}
            className={`form-control form-control-sm${invalidClass}`}
            rows={3}
            value={shownText(field)}
            placeholder={placeholder}
            disabled={readOnly}
            aria-describedby={describedBy}
            onChange={(event) => typeInto(field, event.target.value)}
          />
        );
      case 'number':
      case 'text':
        return (
          <input
            id={id}
            type={kind === 'number' ? 'number' : 'text'}
            className={`form-control form-control-sm${invalidClass}`}
            value={shownText(field)}
            min={kind === 'number' ? field.validation?.minimum : undefined}
            max={kind === 'number' ? field.validation?.maximum : undefined}
            step={kind === 'number' ? (field.validation?.step || 'any') : undefined}
            placeholder={placeholder}
            disabled={readOnly}
            aria-describedby={describedBy}
            onChange={(event) => typeInto(field, event.target.value)}
          />
        );
      default:
        return null;
    }
  }

  function renderField(field) {
    const id = fieldId(field);
    const error = errors[field.key];
    const notice = error ? null : notices.byField[field.key] ?? null;
    const params = errorParameters(field);
    const isSet = !isUnset(configuration[field.key]);
    return (
      <div className="mb-2 service-configuration-field" key={field.key}>
        {controlKind(field) !== 'checkbox' && (
          <label className="form-label small mb-1" htmlFor={id}>{field.label}</label>
        )}
        {renderControl(field)}
        {field.description && <div className="form-text">{field.description}</div>}
        {error && (
          <div className="invalid-feedback d-block" id={`${id}-error`} role="alert">
            {t(`service_setting_error_${error}`, params)}
          </div>
        )}
        {notice && (
          <div className="form-text text-warning-emphasis" role="status">
            <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
            {t(`service_setting_notice_${notice.kind}`)}
            {notice.kind === 'retired_value' && (notice.defaultText ? `: ${notice.defaultText}` : '.')}
            {notice.kind === 'no_longer_valid' && ` ${t(`service_setting_error_${notice.reason}`, params)}`}
          </div>
        )}
        {(notice?.replacement || isSet) && !readOnly && (
          <div className="d-flex flex-wrap gap-1 mt-1">
            {notice?.replacement && (
              <button
                type="button"
                className="btn btn-outline-secondary btn-sm py-0"
                onClick={() => applyReplacement(field, notice.replacement)}
              >
                {`${t('service_setting_switch_to')} «${notice.replacement.label}»`}
              </button>
            )}
            {isSet && (
              <button type="button" className="btn btn-outline-secondary btn-sm py-0" onClick={() => reset(field)}>
                {t('service_settings_use_default')}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="service-configuration-form" ref={formRef}>
      {stale && <p className="form-text">{t('service_settings_stale')}</p>}
      {sections.length === 0 && <p className="form-text">{t('service_settings_none')}</p>}
      {sections.map((section, index) => (section.advanced ? (
        <div key={`advanced-${index}`}>
          <button
            type="button"
            className="btn btn-link btn-sm px-0"
            aria-expanded={advancedOpen ? 'true' : 'false'}
            aria-controls={`${idPrefix}-advanced`}
            onClick={() => setAdvancedChoice(!advancedOpen)}
          >
            <i className={`fa-solid ${advancedOpen ? 'fa-caret-down' : 'fa-caret-right'} me-1`} aria-hidden="true" />
            {t('service_settings_advanced_options')}
          </button>
          {advancedOpen && (
            <fieldset className="service-configuration-section service-configuration-advanced" id={`${idPrefix}-advanced`}>
              {section.fields.map(renderField)}
            </fieldset>
          )}
        </div>
      ) : (
        <fieldset className="service-configuration-section" key={`${section.group ?? ''}-${index}`}>
          {section.group && <legend className="small fw-semibold">{section.group}</legend>}
          {section.fields.map(renderField)}
        </fieldset>
      )))}
      {notices.retiredFields.length > 0 && (
        <div className="service-configuration-retired small" role="status">
          <p className="form-text mb-1">
            <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
            <strong>{t('service_settings_retired_title')}</strong>
            {` ${t('service_settings_retired_help')}`}
          </p>
          <ul className="list-unstyled mb-0">
            {notices.retiredFields.map((setting) => (
              <li key={setting.key}>
                <code>{setting.key}</code>
                {`: ${JSON.stringify(setting.value)} `}
                {!readOnly && (
                  <button
                    type="button"
                    className="btn btn-outline-secondary btn-sm py-0"
                    onClick={() => removeRetired(setting.key)}
                  >
                    {t('service_settings_remove')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
