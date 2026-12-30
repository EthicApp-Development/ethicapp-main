import { hasUnsavedChanges } from '../../model/index.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { SAVE_STATUS } from './designSaver.js';
import { useDesignSaverContext, useSaverState } from './useDesignSaver.js';
import './saving.scss';

function firstTypingProblem(state) {
  return Object.values(state.typingProblems ?? {})[0] ?? null;
}

// What the bar says for each state of the saving controller, with its icon.
// The failures are also said to screen readers; "Guardando…" and
// "Guardado", which follow every keystroke, are not.
function describe(status, state, t) {
  switch (status) {
    case SAVE_STATUS.PENDING:
    case SAVE_STATUS.SAVING:
      return { text: t('design_editor_saving_saving'), icon: 'spinner', tone: 'muted' };
    case SAVE_STATUS.SAVED:
      return { text: t('design_editor_saving_saved'), icon: 'fa-solid fa-check', tone: 'success' };
    case SAVE_STATUS.RETRYING:
      return { text: t('design_editor_saving_retrying'), icon: 'fa-solid fa-rotate', tone: 'warning', announce: true };
    case SAVE_STATUS.WAITING: {
      const problem = firstTypingProblem(state);
      const text = problem
        ? t('design_editor_saving_waiting', { problem: t(problem.messageKey, problem.params) })
        : t('design_editor_save_state_unsaved');
      return { text, icon: 'fa-solid fa-circle-exclamation', tone: 'warning', announce: true };
    }
    case SAVE_STATUS.REFUSED:
    case SAVE_STATUS.CONFLICT:
      return { text: t('design_editor_save_state_unsaved'), icon: 'fa-solid fa-circle-exclamation', tone: 'danger', announce: true };
    default:
      return null;
  }
}

/**
 * The editor bar's save state (slot `SaveState`, #1556; frame I of
 * docs/design/design-editor/): "Guardando…", "Guardado", "Sin guardar",
 * that a failed save is being retried (with "Reintentar ahora"), or which
 * field keeps the design from being saved. Without a saving controller (the
 * editor's tests of other sub-issues), it says "Sin guardar" while the
 * design has changes.
 *
 * Props: `{ store, state }`.
 */
export default function SaveState({ state }) {
  const { t } = useTranslation();
  const saver = useDesignSaverContext();
  const saving = useSaverState(saver);

  if (!saver) {
    if (!state.history || !hasUnsavedChanges(state.history)) {
      return null;
    }
    return (
      <span className="design-editor-save-state text-body-secondary small" role="status">
        {t('design_editor_save_state_unsaved')}
      </span>
    );
  }

  const shown = describe(saving.status, state, t);
  return (
    <span className="design-editor-save-state small" data-save-status={saving.status}>
      {shown && (
        <span className={`design-editor-save-state-text design-editor-save-state-${shown.tone}`} title={shown.text}>
          {shown.icon === 'spinner'
            ? <span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />
            : <i className={`${shown.icon} me-1`} aria-hidden="true" />}
          {shown.text}
        </span>
      )}
      {saving.status === SAVE_STATUS.RETRYING && (
        <button type="button" className="btn btn-link btn-sm design-editor-save-state-retry" onClick={() => saver.flush()}>
          {t('design_editor_saving_retry_now')}
        </button>
      )}
      <span className="visually-hidden" role="status" aria-live="polite">
        {shown?.announce ? shown.text : ''}
      </span>
    </span>
  );
}
