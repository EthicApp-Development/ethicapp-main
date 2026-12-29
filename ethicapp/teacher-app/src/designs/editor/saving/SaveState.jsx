import { hasUnsavedChanges } from '../../model/index.js';
import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * The editor bar's save state (slot `SaveState`, #1555). Sub-issue 08
 * (#1556) owns this folder and replaces it with the saving controller's
 * state ("Guardando…", "Guardado", "Sin guardar", retrying). Until then the
 * editor saves nothing, and this says when the design has changes.
 *
 * Props: `{ store, state }`.
 */
export default function SaveState({ state }) {
  const { t } = useTranslation();
  if (!state.history || !hasUnsavedChanges(state.history)) {
    return null;
  }
  return (
    <span className="design-editor-save-state text-body-secondary small" role="status">
      {t('design_editor_save_state_unsaved')}
    </span>
  );
}
