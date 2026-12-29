// What the dashboard says and reads once a change or a restart is done
// (#1534, epic #1502), as DashboardController afterCorrection and
// afterPhaseRestart do in the AngularJS dashboard.

/** How long a change's or a restart's toast stays (CORRECTION_TOAST_TIMEOUT_MS). */
export const CORRECTION_TOAST_TIMEOUT_MS = 6000;

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * The phase in progress that a restart applies to, `{ phaseId, phaseNumber }`,
 * or null: there is none, or the activity is finished or archived
 * (DashboardController canRestartPhase).
 */
export function restartablePhase(descriptor) {
  const phaseId = positiveId(descriptor?.currentPhase?.id);
  if (phaseId === null || descriptor.status === 'finished' || descriptor.archived === true) {
    return null;
  }
  return { phaseId, phaseNumber: positiveId(descriptor.currentPhase.number) };
}

/**
 * The toast of a restart dialog's result, `{ restarted, alreadyRestarted,
 * phaseNumber }`: the phase restarted, or it was already restarted.
 */
export function restartToast(result) {
  return {
    type: result.alreadyRestarted ? 'warning' : 'success',
    messageKey: result.alreadyRestarted ? 'dashboard_phase_already_restarted_toast' : 'dashboard_phase_restarted_toast',
    params: { number: result.phaseNumber },
    timeout: CORRECTION_TOAST_TIMEOUT_MS
  };
}

/** The toast of a saved change, correctionResult(): "no change" included. */
export function correctionToast(result) {
  return {
    type: result.status === 'unchanged' ? 'info' : 'success',
    messageKey: result.savedKey,
    params: { number: result.phaseNumber },
    timeout: CORRECTION_TOAST_TIMEOUT_MS
  };
}

/**
 * What the store reads again after a saved change (store.followCorrection):
 * the corrected phase, and the restarted one for a change that restarted it.
 */
export function followedCorrection(result) {
  return {
    phaseId: result.phaseId,
    phaseNumber: result.phaseNumber,
    restartedPhaseId: result.restarted ? result.phaseId : null
  };
}
