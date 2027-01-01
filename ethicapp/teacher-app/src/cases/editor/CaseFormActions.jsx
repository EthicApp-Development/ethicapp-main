import { useTranslation } from '../../i18n/useTranslation.js';
import { CASE_FORM_MODES } from './caseForm.js';

/**
 * "Cancelar" and the save, in the editor bar and again at the end of the
 * form (#1607; frames A and C). The save reads "Guardar" on the create page
 * and "Guardar cambios" on the edit page. Nothing saves by itself (decision
 * of 2026-12-31, question 4). The design create page (#1644) names its
 * button "Crear diseño" with `saveKey`.
 *
 * Props: `{ mode, saving, disabled, saveKey, onSave, onCancel, className }`:
 * `disabled` holds the save for a reason of the page's own; `saveKey`
 * replaces the save's text.
 */
export default function CaseFormActions({
  mode,
  saving = false,
  disabled = false,
  saveKey = null,
  onSave,
  onCancel,
  className = ''
}) {
  const { t } = useTranslation();
  const defaultSaveKey = mode === CASE_FORM_MODES.CREATE ? 'save' : 'case_editor_save_changes';
  return (
    <div className={`case-editor-actions ${className}`.trim()}>
      <button type="button" className="btn btn-outline-secondary" onClick={onCancel}>{t('cancel')}</button>
      <button type="button" className="btn btn-primary" disabled={saving || disabled} onClick={onSave}>
        {saving && <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />}
        {t(saveKey ?? defaultSaveKey)}
      </button>
    </div>
  );
}
