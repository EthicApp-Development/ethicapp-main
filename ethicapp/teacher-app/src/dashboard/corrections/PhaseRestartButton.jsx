import { useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useActivitySnapshot } from '../state/hooks.js';
import { selectDescriptor } from '../state/selectors.js';
import { restartToast, restartablePhase } from './correctionNotices.js';
import { correctionsApi } from './correctionsApi.js';
import PhaseRestartDialog from './PhaseRestartDialog.jsx';

/**
 * "Restart phase" in the activity bar (#1534, epic #1502), the AngularJS
 * `activity-controls` restart: it opens PhaseRestartDialog for the phase in
 * progress, one at a time (the modal dialog makes the page inert, so the
 * button keeps the focus to return to), and says in a toast that the phase restarted, or
 * that it was already restarted. Nothing without a phase in progress.
 *
 * `onToast` shows a message in the dashboard's toasts (useDashboardToasts).
 */
export default function PhaseRestartButton({ store, onToast, disabled = false, api = correctionsApi }) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const phase = restartablePhase(selectDescriptor(state));
  const [open, setOpen] = useState(null);

  if (!phase && !open) {
    return null;
  }

  const close = (result) => {
    setOpen(null);
    if (!result) {
      return;
    }
    onToast?.(restartToast(result));
  };

  return (
    <>
      {phase && (
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm activity-restart-button"
          disabled={disabled}
          onClick={() => setOpen(phase)}
        >
          <i className="fa-solid fa-rotate-left text-warning me-1" aria-hidden="true" />
          {t('restart_phase_button')}
        </button>
      )}
      {open && (
        <PhaseRestartDialog
          store={store}
          api={api}
          phaseId={open.phaseId}
          phaseNumber={open.phaseNumber}
          onClose={close}
        />
      )}
    </>
  );
}
