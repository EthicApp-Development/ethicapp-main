import { useTranslation } from '../../i18n/useTranslation.js';
import { RIGHTS_STATUS_OPTIONS } from './caseSharingForm.js';

function RequiredMark() {
  return <span className="text-danger" aria-hidden="true"> *</span>;
}

/**
 * The case's rights and license fields, a port of the AngularJS
 * `case-rights-editor` (components/case-rights-editor.component.js) for the
 * case publication dialog: rights status, license, attribution, notes, and
 * the permission statement or commercial source the status asks for.
 *
 * - `form`, `licenses` (GET /licenses), `showErrors`;
 * - `onChange(name, value)`, `onRightsStatusChange(value)`.
 */
export default function CaseRightsFields({ form, licenses, showErrors, onChange, onRightsStatusChange, idPrefix }) {
  const { t } = useTranslation();
  const id = (name) => `${idPrefix}-${name}`;
  const required = (name) => showErrors && !form[name] && (
    <div className="invalid-feedback d-block">{t('ethical_cases_validation_required')}</div>
  );

  return (
    <>
      <div className="mb-3">
        <label className="form-label" htmlFor={id('rights-status')}>
          {t('rights_status')}<RequiredMark />
        </label>
        <select
          id={id('rights-status')}
          className={`form-select${showErrors && !form.rightsStatus ? ' is-invalid' : ''}`}
          value={form.rightsStatus}
          required
          onChange={(event) => onRightsStatusChange(event.target.value)}
        >
          {RIGHTS_STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{t(option.labelKey)}</option>
          ))}
        </select>
        {required('rightsStatus')}
      </div>

      <div className="mb-3">
        <label className="form-label" htmlFor={id('license')}>
          {t('license')}<RequiredMark />
        </label>
        <select
          id={id('license')}
          className={`form-select${showErrors && !form.licenseCode ? ' is-invalid' : ''}`}
          value={form.licenseCode}
          required
          onChange={(event) => onChange('licenseCode', event.target.value)}
        >
          {!licenses.some((license) => license.code === form.licenseCode) && <option value={form.licenseCode} />}
          {licenses.map((license) => (
            <option key={license.code} value={license.code}>{license.name}</option>
          ))}
        </select>
        {required('licenseCode')}
      </div>

      <div className="mb-3">
        <label className="form-label" htmlFor={id('attribution')}>{t('attribution_text')}</label>
        <textarea
          id={id('attribution')}
          className="form-control"
          rows={2}
          value={form.attributionText}
          onChange={(event) => onChange('attributionText', event.target.value)}
        />
      </div>

      <div className="mb-3">
        <label className="form-label" htmlFor={id('notes')}>{t('license_notes')}</label>
        <textarea
          id={id('notes')}
          className="form-control"
          rows={2}
          value={form.licenseNotes}
          onChange={(event) => onChange('licenseNotes', event.target.value)}
        />
      </div>

      {form.rightsStatus === 'used_with_permission' && (
        <div className="mb-3">
          <label className="form-label" htmlFor={id('permission')}>{t('permission_statement')}</label>
          <textarea
            id={id('permission')}
            className="form-control"
            rows={3}
            value={form.permissionStatement}
            onChange={(event) => onChange('permissionStatement', event.target.value)}
          />
        </div>
      )}

      {form.rightsStatus === 'commercial_license' && (
        <div className="mb-3">
          <label className="form-label" htmlFor={id('commercial')}>{t('commercial_source')}</label>
          <input
            id={id('commercial')}
            type="text"
            className="form-control"
            value={form.commercialSource}
            onChange={(event) => onChange('commercialSource', event.target.value)}
          />
        </div>
      )}
    </>
  );
}
