import { useCallback, useEffect } from 'react';
import { useBlocker } from 'react-router';
import ModalDialog from '../../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { SAVE_STATUS } from './designSaver.js';
import { useSaverState } from './useDesignSaver.js';

/**
 * Asks before leaving the editor while something is not saved yet (#1556;
 * frame I of docs/design/design-editor/): a change waiting to be saved, a
 * save in flight, a refused save or one refused with DESIGN_CHANGED.
 *
 * - Leaving for another route of the teacher app goes through react-router's
 *   blocker. A blocked navigation first saves what waits; when that save
 *   succeeds the navigation goes on by itself, otherwise a dialog asks.
 * - Leaving the page (another AngularJS page, a reload, closing the tab)
 *   goes through `beforeunload`, which the browser asks about.
 *
 * Needs a data router (createBrowserRouter), as the teacher app's.
 *
 * Props: `{ saver }`.
 */
export default function LeaveGuard({ saver }) {
  const { t } = useTranslation();
  const saving = useSaverState(saver);
  const pending = saving.pending;

  const shouldBlock = useCallback(
    ({ currentLocation, nextLocation }) => saver.hasPendingWork()
      && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
    [saver]
  );
  const blocker = useBlocker(shouldBlock);
  const blocked = blocker.state === 'blocked';

  useEffect(() => {
    if (blocked) {
      saver.flush();
    }
  }, [blocked, saver]);

  useEffect(() => {
    if (blocked && !pending) {
      blocker.proceed();
    }
  }, [blocked, pending, blocker]);

  useEffect(() => {
    if (!pending) {
      return undefined;
    }
    const warn = (event) => {
      event.preventDefault();
      // Older browsers ask only when a return value is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);

  if (!blocked || !pending) {
    return null;
  }

  const savingNow = saving.status === SAVE_STATUS.SAVING || saving.status === SAVE_STATUS.PENDING;
  return (
    <ModalDialog
      title={t('design_editor_saving_leave_title')}
      onCancel={() => blocker.reset()}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary btn-sm" data-autofocus onClick={() => blocker.reset()}>
            {t('design_editor_saving_leave_stay')}
          </button>
          <button type="button" className="btn btn-danger btn-sm" onClick={() => blocker.proceed()}>
            {t('design_editor_saving_leave_confirm')}
          </button>
        </>
      )}
    >
      <p className="mb-0">
        {savingNow && <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />}
        {t(savingNow ? 'design_editor_saving_leave_saving' : 'design_editor_saving_leave_body')}
      </p>
    </ModalDialog>
  );
}
