// The steps a change dialog goes through (#1534, epic #1502), shared by the
// item dialog and the questions dialog: a port of what the AngularJS
// ItemCorrectionModalController and PhaseItemsModalController share
// (services/item-correction-dialog.service.js and
// phase-items-dialog.service.js), on the helpers of correction-outcomes.js
// and phase-restart.js.
//
// - The edit step sends the change. A change that restarts the phase in
//   progress asks for the confirmation first; so does a refusal that finds
//   one (correctionRefusalStep). A later phase's text change found
//   structural is sent again as structural.
// - The phase start the teacher saw is taken when the dialog opens, or when
//   a phase that started meanwhile asks for a restart, from the store's
//   phase clock. A restart made since then, by another dashboard, stops the
//   change before anything is sent (RESTARTED_MEANWHILE); one the server
//   finds says the change was not applied (RESTARTED_NOT_APPLIED).
// - A saved change closes the dialog with correctionResult(), unless it was
//   carried to the library design: the result step says what reached it.
// - While a request runs the dialog cannot be closed, and a second click
//   sends nothing.
import { useCallback, useRef, useState } from 'react';
import {
  DIALOG_STEPS,
  REFUSAL_STEPS,
  correctionErrorView,
  correctionRefusalStep,
  correctionResult,
  designCarryView
} from '@ethicapp/teacher-helpers/correction-outcomes.js';
import { CORRECTION_ACTIONS, PHASE_STATUS } from '@ethicapp/teacher-helpers/item-corrections.js';
import { restartExpectedStartedAt, restartedSince } from '@ethicapp/teacher-helpers/phase-restart.js';

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * @param {object} options
 * @param {object} options.store - The activity's store, for its phase clock.
 * @param {object} options.phase - The dialog's phase (activityDesignView()).
 * @param {number|null} options.designId - The activity's library design.
 * @param {Array<object>} options.designPhases - The snapshot's phases when
 *     the dialog opened.
 * @param {(request: { action: string, restart: boolean,
 *     expectedStartedAt: string|null }) => Promise<object>} options.send -
 *     Sends the change; resolves the corrections API's outcome.
 * @param {(result: object|null) => void} options.onClose - Closes the
 *     dialog with what was saved, or null.
 */
export function useCorrectionFlow({ store, phase, designId, designPhases, send, onClose }) {
  const [step, setStep] = useState(DIALOG_STEPS.EDIT);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  // The phase whose restart the teacher confirms, and its start as seen.
  const [restart, setRestart] = useState(() => {
    const phaseId = phase.status === PHASE_STATUS.CURRENT ? positiveId(phase.stageId) : null;
    return {
      phaseId,
      startedAt: phaseId ? restartExpectedStartedAt(store.getState().clock, phaseId) : null
    };
  });
  const restartRef = useRef(restart);
  const submittingRef = useRef(false);
  const savedRef = useRef(null);

  const keepRestart = useCallback((next) => {
    restartRef.current = next;
    setRestart(next);
  }, []);

  const confirmRestartStep = useCallback((phaseId = null) => {
    const seen = restartRef.current;
    if (!seen.startedAt) {
      const restartPhaseId = seen.phaseId ?? positiveId(phaseId);
      keepRestart({
        phaseId: restartPhaseId,
        startedAt: restartExpectedStartedAt(store.getState().clock, restartPhaseId)
      });
    }
    setStep(DIALOG_STEPS.CONFIRM_RESTART);
  }, [store, keepRestart]);

  const finish = useCallback((data) => {
    const result = correctionResult(data, phase);
    savedRef.current = result;
    const designView = designCarryView(data?.design, { designId, phases: designPhases });
    if (designView) {
      setSaved({ result, designView });
      setStep(DIALOG_STEPS.RESULT);
      return;
    }
    onClose(result);
  }, [phase, designId, designPhases, onClose]);

  const submit = useCallback(async (firstAction, withRestart) => {
    if (submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    let action = firstAction;

    try {
      for (;;) {
        const outcome = await send({
          action,
          restart: withRestart,
          expectedStartedAt: withRestart ? restartRef.current.startedAt : null
        });
        if (outcome.ok) {
          finish(outcome.data);
          return;
        }
        const next = correctionRefusalStep({ outcome, action, restart: withRestart, phaseStatus: phase.status });
        if (next.step === REFUSAL_STEPS.RETRY_STRUCTURAL) {
          action = CORRECTION_ACTIONS.STRUCTURAL;
          continue;
        }
        if (next.step === REFUSAL_STEPS.CONFIRM_RESTART) {
          confirmRestartStep(next.phaseId);
          return;
        }
        setStep(DIALOG_STEPS.EDIT);
        setError(next.error);
        return;
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [send, finish, confirmRestartStep, phase.status]);

  /**
   * Sends the change as `plan` says (correctionPlan()), or asks to confirm
   * the restart of the phase in progress first.
   */
  const save = useCallback((plan) => {
    if (submittingRef.current) {
      return Promise.resolve();
    }
    if (plan.action === CORRECTION_ACTIONS.STRUCTURAL && plan.restart) {
      setError(null);
      confirmRestartStep();
      return Promise.resolve();
    }
    return submit(plan.action, false);
  }, [submit, confirmRestartStep]);

  /** Sends the confirmed restart, unless the phase restarted since it was seen. */
  const confirmRestart = useCallback(() => {
    if (submittingRef.current) {
      return Promise.resolve();
    }
    const seen = restartRef.current;
    if (restartedSince(seen.startedAt, store.getState().clock, seen.phaseId)) {
      setStep(DIALOG_STEPS.EDIT);
      setError(correctionErrorView({ status: 409, code: 'RESTARTED_MEANWHILE' }));
      return Promise.resolve();
    }
    return submit(CORRECTION_ACTIONS.STRUCTURAL, true);
  }, [store, submit]);

  const backToEdit = useCallback(() => {
    if (!submittingRef.current) {
      setStep(DIALOG_STEPS.EDIT);
    }
  }, []);

  /** Closes the dialog with what was saved; not while a request runs. */
  const close = useCallback(() => {
    if (!submittingRef.current) {
      onClose(savedRef.current);
    }
  }, [onClose]);

  return {
    step,
    submitting,
    error,
    result: saved?.result ?? null,
    designView: saved?.designView ?? null,
    restartPhaseId: restart.phaseId,
    save,
    confirmRestart,
    backToEdit,
    close
  };
}
