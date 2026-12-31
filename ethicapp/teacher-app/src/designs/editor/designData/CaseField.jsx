import { useId } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { casesApi as defaultCasesApi } from '../../../cases/api/casesApi.js';
import CaseSearchSelector from '../../create/CaseSearchSelector.jsx';
import { caseLabel } from '../../create/newDesignForm.js';

/**
 * The design's case (#1555, frame H of docs/design/design-editor/): the
 * create page's case search (#1553), or, once activities use the design,
 * the case shown locked. `onChange(caseObject)`, null for no case.
 */
export default function CaseField({ value, onChange, locked = false, disabled = false, api = defaultCasesApi }) {
  const { t } = useTranslation();
  const inputId = useId();

  if (!locked) {
    return (
      <CaseSearchSelector
        selectedCase={value}
        onSelect={onChange}
        onClear={() => onChange(null)}
        search={api.search}
        disabled={disabled}
      />
    );
  }

  return (
    <div className="design-editor-case">
      <label className="form-label" htmlFor={inputId}>{t('design_associated_case_label')}</label>
      <div className="input-group">
        <input
          id={inputId}
          type="text"
          className="form-control"
          readOnly
          value={value ? caseLabel(value) : t('design_no_case_associated')}
        />
        <span className="input-group-text" title={t('design_editor_locked_label')}>
          <i className="fa-solid fa-lock" aria-hidden="true" />
          <span className="visually-hidden">{t('design_editor_locked_label')}</span>
        </span>
      </div>
    </div>
  );
}
