import { useEffect, useRef } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { activityReportsUrl } from './activityLinks.js';
import HoldToConfirmButton from './HoldToConfirmButton.jsx';

/**
 * The controls of the activity bar (#1527), a port of the AngularJS
 * `activity-controls` directive: while the activity runs, start the next
 * phase (not on the last one) and end the activity, both held for 2.5 s;
 * once it is finished, "Activity reports", which leads to the AngularJS
 * reports page as today. `restartControl`, "Restart phase" (11/12 of the
 * epic, src/dashboard/corrections/PhaseRestartButton.jsx), sits between
 * them while the activity runs.
 *
 * `focusReports` moves the focus to the reports button when it appears, as
 * after the teacher ended the activity from the keyboard.
 */
export default function ActivityControls({
  sessionId,
  isFinished,
  isLastPhase,
  pending = {},
  onStartNextPhase,
  onEndActivity,
  restartControl = null,
  focusReports = false,
  navigate = (url) => window.location.assign(url)
}) {
  const { t } = useTranslation();
  const reportsRef = useRef(null);

  useEffect(() => {
    if (isFinished && focusReports) {
      reportsRef.current?.focus();
    }
  }, [isFinished, focusReports]);

  if (isFinished) {
    return (
      <div className="activity-controls">
        <button
          ref={reportsRef}
          type="button"
          className="btn btn-outline-secondary btn-sm"
          onClick={() => navigate(activityReportsUrl(sessionId))}
        >
          <i className="fa-solid fa-file-export text-primary me-1" aria-hidden="true" />
          {t('activity_reports_button')}
        </button>
      </div>
    );
  }

  const busy = Boolean(pending.nextPhase || pending.finish);

  return (
    <div className="activity-controls">
      {!isLastPhase && (
        <HoldToConfirmButton
          tone="success"
          iconClassName="fa-solid fa-forward"
          tip={t('activity_hold_next_phase_tip')}
          busy={busy}
          onConfirm={onStartNextPhase}
        >
          {t('start_next_phase_button')}
        </HoldToConfirmButton>
      )}
      {restartControl}
      <HoldToConfirmButton
        tone="danger"
        iconClassName="fa-solid fa-stop-circle"
        tip={t('activity_hold_end_activity_tip')}
        busy={busy}
        onConfirm={onEndActivity}
      >
        {t('end_activity_button')}
      </HoldToConfirmButton>
    </div>
  );
}
