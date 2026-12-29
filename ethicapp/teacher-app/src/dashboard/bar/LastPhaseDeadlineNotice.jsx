import { useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useActivitySnapshot } from '../state/hooks.js';
import { selectLastPhaseDeadlineNotice } from '../state/selectors.js';

/**
 * The notice under the activity bar when the last phase of a hard-mode
 * activity reached its deadline (#1116, #1527): the activity stays open
 * until the teacher finishes it. It shows once the server says the deadline
 * was reached, or once the kept clock says it passed; once closed, it stays
 * closed for that deadline (dashboard/state/phaseDeadlineNotice.js). Never once
 * the activity is finished, `isFinished` included, which the bar knows as
 * soon as the teacher ends it.
 */
export default function LastPhaseDeadlineNotice({ store, isFinished = false, now = Date.now }) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const [dismissedKey, setDismissedKey] = useState(null);
  const notice = isFinished ? null : selectLastPhaseDeadlineNotice(state, { localNowMs: now(), dismissedKey });

  if (!notice) {
    return null;
  }

  return (
    <div className="alert alert-warning alert-dismissible activity-deadline-notice" role="status">
      <p className="activity-deadline-notice-title">
        <i className="fa-solid fa-hourglass-end me-1" aria-hidden="true" />
        {t('dashboard_last_phase_deadline_title')}
      </p>
      <p>{t('dashboard_last_phase_deadline_body')}</p>
      <button
        type="button"
        className="btn-close"
        aria-label={t('dashboard_last_phase_deadline_dismiss')}
        onClick={() => setDismissedKey(notice.key)}
      />
    </div>
  );
}
