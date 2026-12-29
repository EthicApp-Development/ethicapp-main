import { useEffect, useId, useRef, useState } from 'react';
import { correctionErrorView } from '@ethicapp/teacher-helpers/correction-outcomes.js';
import { RESTART_REASON_MAX_LENGTH, restartReason } from '@ethicapp/teacher-helpers/phase-restart.js';
import { isRestart } from '@ethicapp/teacher-helpers/phase-transition-sync.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { ACTIVITY_NOTICES } from '../state/activityStore.js';
import { useActivityNotice } from '../state/hooks.js';
import { CorrectionError, RestartImpact, SaveButton } from './CorrectionParts.jsx';
import { correctionsApi } from './correctionsApi.js';
import ModalDialog from './ModalDialog.jsx';
import { readRestartImpact, restartExpectation, restartPhase } from './phaseRestart.js';

/**
 * The "Restart phase" dialog (#1534, epic #1502), a port of the AngularJS
 * phase-restart-modal (services/phase-restart-dialog.service.js).
 *
 * When it opens it reads what the restart would move to the superseded run,
 * as the server reports it (the phase's responses and chat messages), and
 * the phase start the teacher sees, from the phase clock. It then says what
 * a restart does and what moves, takes an optional note, and restarts the
 * phase only once the teacher confirms. "Cancel" has the focus.
 *
 * The start it read is sent as `expectedStartedAt`, so a restart made while
 * the dialog was open, by another dashboard or a double click, is refused
 * with 409 PHASE_RESTARTED. That refusal closes the dialog with
 * `alreadyRestarted`, since the activity was read again; so does a restart
 * of the phase announced while the dialog is open. Other refusals keep it
 * open and say why. While the request runs it cannot be closed.
 *
 * - `phaseId`, `phaseNumber`: the phase in progress.
 * - `onClose(result)`: `{ restarted, alreadyRestarted, phaseNumber }`, or
 *   null when the teacher cancelled.
 */
export default function PhaseRestartDialog({ store, phaseId, phaseNumber, onClose, api = correctionsApi }) {
  const { t } = useTranslation();
  const id = useId();
  const [prepared, setPrepared] = useState(null);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const submittingRef = useRef(false);
  const closedRef = useRef(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      restartExpectation(store, phaseId),
      readRestartImpact({ api, store, phaseId })
    ]).then(([expectedStartedAt, impact]) => {
      if (active) {
        setPrepared({ expectedStartedAt, impact });
      }
    });
    return () => {
      active = false;
    };
  }, [api, store, phaseId]);

  const closeWith = (result) => {
    if (closedRef.current) {
      return;
    }
    closedRef.current = true;
    onClose(result === null ? null : { ...result, phaseNumber });
  };

  // The phase restarted elsewhere while the dialog is open. This dashboard's
  // own restart notifies its restart while its request runs, and is not
  // taken for another one.
  useActivityNotice(store, ACTIVITY_NOTICES.PHASE_TRANSITION, (notice) => {
    if (isRestart(notice) && Number(notice.phaseId) === Number(phaseId) && !submittingRef.current) {
      closeWith({ restarted: false, alreadyRestarted: true });
    }
  });

  const confirm = async () => {
    if (submittingRef.current || !prepared) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const outcome = await restartPhase({
        api,
        store,
        phaseId,
        reason: restartReason(reason),
        expectedStartedAt: prepared.expectedStartedAt
      });
      if (outcome.ok) {
        closeWith({ restarted: true, alreadyRestarted: false });
        return;
      }
      if (outcome.code === 'PHASE_RESTARTED') {
        closeWith({ restarted: false, alreadyRestarted: true });
        return;
      }
      setError(correctionErrorView(outcome));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const cancel = () => {
    if (!submittingRef.current) {
      closeWith(null);
    }
  };

  return (
    <ModalDialog
      className="phase-restart-dialog"
      title={t('corrections_restart_dialog_title', { number: phaseNumber })}
      busy={submitting}
      onCancel={cancel}
      footer={(
        <>
          <button
            type="button"
            className="btn btn-outline-secondary"
            data-autofocus=""
            disabled={submitting}
            onClick={cancel}
          >
            {t('cancel')}
          </button>
          <SaveButton
            tone="danger"
            className="phase-restart-confirm"
            label="corrections_restart_confirm"
            busyLabel="corrections_restarting"
            params={{ number: phaseNumber }}
            submitting={submitting}
            disabled={!prepared}
            onClick={confirm}
          />
        </>
      )}
    >
      <RestartImpact impact={prepared?.impact ?? null} loading={!prepared} />
      <div className="mb-3">
        <label className="form-label" htmlFor={id}>{t('corrections_reason_label')}</label>
        <textarea
          id={id}
          className="form-control"
          rows={2}
          maxLength={RESTART_REASON_MAX_LENGTH}
          placeholder={t('corrections_restart_reason_placeholder')}
          value={reason}
          disabled={submitting}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <CorrectionError error={error} />
    </ModalDialog>
  );
}
