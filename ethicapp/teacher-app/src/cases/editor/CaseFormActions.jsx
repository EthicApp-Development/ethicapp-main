import { useTranslation } from '../../i18n/useTranslation.js';
import { CASE_FORM_MODES } from './caseForm.js';

/**
 * "Cancelar" and the save, in the editor bar and again at the end of the
 * form (#1607; frames A and C). The save reads "Guardar" on the create page
 * and "Guardar cambios" on the edit page. Nothing saves by itself (decision
 * of 2026-12-31, question 4).
 *
 * Props: `{ mode, saving, onSave, onCancel, className }`.
 */
export default function CaseFormActions({ mode, saving = false, onSave, onCancel, className = '' }) {
  const { t } = useTranslation();
  return (
    <div className={`case-editor-actions ${className}`.trim()}>
      <button type="button" className="btn btn-outline-secondary" onClick={onCancel}>{t('cancel')}</button>
      <button type="button" className="btn btn-primary" disabled={saving} onClick={onSave}>
        {saving && <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />}
        {mode === CASE_FORM_MODES.CREATE ? t('save') : t('case_editor_save_changes')}
      </button>
    </div>
  );
}
