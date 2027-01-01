import { useCallback, useEffect } from 'react';
import { useBlocker } from 'react-router';
import ModalDialog from '../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * Asks before leaving the case editor with unsaved changes (#1608; frame K
 * of docs/design/case-editor/, decision of 2026-12-31, question 9), as the
 * design editor's LeaveGuard (designs/editor/saving/) does, with its
 * question, "¿Salir sin guardar?", "Quedarme" and "Salir sin guardar". The
 * case editor does not save by itself, so a blocked navigation always asks.
 *
 * - Leaving for another route of the teacher app ("← Casos", "Cancelar",
 *   a sidebar link) goes through react-router's blocker.
 * - Leaving the page (a page outside the teacher app, a reload, closing
 *   the tab) goes through `beforeunload`, which the browser asks about.
 *
 * Needs a data router (createBrowserRouter), as the teacher app's.
 *
 * Props: `{ when, allowLeaveRef, bodyKey }`: `when`, the form has unsaved
 * changes; `allowLeaveRef.current`, set by the page right before it leaves
 * on its own (after creating a case), lets that navigation through;
 * `bodyKey`, the question's text, the case editor's by default. The design
 * create page (#1644) asks with its own text.
 */
export default function CaseLeaveGuard({ when, allowLeaveRef, bodyKey = 'case_editor_leave_body' }) {
  const { t } = useTranslation();

  const shouldBlock = useCallback(
    ({ currentLocation, nextLocation }) => when
      && !allowLeaveRef.current
      && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
    [when, allowLeaveRef]
  );
  const blocker = useBlocker(shouldBlock);
  const blocked = blocker.state === 'blocked';

  // A form saved while the question is open has nothing left to lose.
  useEffect(() => {
    if (blocked && !when) {
      blocker.proceed();
    }
  }, [blocked, when, blocker]);

  useEffect(() => {
    if (!when) {
      return undefined;
    }
    const warn = (event) => {
      if (allowLeaveRef.current) {
        return;
      }
      event.preventDefault();
      // Older browsers ask only when a return value is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [when, allowLeaveRef]);

  if (!blocked || !when) {
    return null;
  }

  return (
    <ModalDialog
      title={t('design_editor_saving_leave_title')}
      onCancel={() => blocker.reset()}
      className="case-editor-leave"
      footer={(
        <>
          <button type="button" className="btn btn-outline-danger" onClick={() => blocker.proceed()}>
            {t('design_editor_saving_leave_confirm')}
          </button>
          <button type="button" className="btn btn-primary" data-autofocus onClick={() => blocker.reset()}>
            {t('design_editor_saving_leave_stay')}
          </button>
        </>
      )}
    >
      <p className="mb-0">{t(bodyKey)}</p>
    </ModalDialog>
  );
}
