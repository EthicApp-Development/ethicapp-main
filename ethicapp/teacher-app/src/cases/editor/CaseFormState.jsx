import { useTranslation } from '../../i18n/useTranslation.js';
import { problemCountText } from './caseEditorText.js';
import { CASE_FORM_MODES } from './caseForm.js';

/**
 * The form's state in the editor bar (#1607; frames B, C and G): "n
 * problemas" after a refused save, a button that goes to the problem
 * summary; "Guardando…" while a save is on its way; "Sin guardar" once
 * something changed; on the edit page, "Sin cambios" otherwise.
 *
 * Props: `{ form, saving }`: `form` from useCaseForm.
 */
export default function CaseFormState({ form, saving = false }) {
  const { t } = useTranslation();
  const problemCount = form.shownProblems.length;

  let shown = null;
  if (problemCount > 0) {
    shown = (
      <button type="button" className="btn btn-link btn-sm p-0 case-editor-state-problems" onClick={form.focusSummary}>
        <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
        {problemCountText(t, problemCount)}
      </button>
    );
  } else if (saving) {
    shown = (
      <span className="text-body-secondary">
        <span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />
        {t('design_editor_saving_saving')}
      </span>
    );
  } else if (form.dirty) {
    shown = (
      <span className="case-editor-state-unsaved">
        <span className="case-editor-state-dot" aria-hidden="true" />
        {t('design_editor_save_state_unsaved')}
      </span>
    );
  } else if (form.mode === CASE_FORM_MODES.EDIT) {
    shown = (
      <span className="text-body-secondary">
        <i className="fa-solid fa-check me-1" aria-hidden="true" />
        {t('case_editor_state_clean')}
      </span>
    );
  }

  return <span className="case-editor-state small" aria-live="polite">{shown}</span>;
}
