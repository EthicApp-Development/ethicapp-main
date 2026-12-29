// The restart of the phase in progress from the React dashboard (#1534, epic
// #1502): a port of ActivityStateService.restartExpectation and restartPhase
// (ethicapp/frontend/assets/js/services/activity-state.service.js) over the
// activity's store, and the restart's impact as the server reports it, on
// the shared helpers of helpers/phase-restart.js.
import { restartExpectedStartedAt, restartImpact } from '@ethicapp/teacher-helpers/phase-restart.js';

/** The codes after which the activity is read again, as the phase changed. */
const PHASE_CHANGED_CODES = new Set(['PHASE_RESTARTED', 'PHASE_NOT_CURRENT']);

/**
 * The `expectedStartedAt` of a restart of phase `phaseId` (wave 4 contract
 * 26): the kept clock's `startedAt` while it describes that phase, else the
 * clock read again; null when there is none. A dialog takes it when it
 * opens, so a restart made meanwhile by another dashboard is refused with
 * 409 PHASE_RESTARTED instead of restarting the phase again.
 * @param {object} store - The activity's store.
 * @param {number} phaseId
 * @returns {Promise<string|null>}
 */
export async function restartExpectation(store, phaseId) {
  const kept = restartExpectedStartedAt(store.getState().clock, phaseId);
  if (kept) {
    return kept;
  }
  return restartExpectedStartedAt(await store.refreshClock(), phaseId);
}

/**
 * Restarts the activity's current phase, sending the phase start the teacher
 * saw (`expectedStartedAt`), never one read at submit time, so a double
 * click, or a restart from another dashboard while the dialog was open, is
 * refused with 409 PHASE_RESTARTED. After a restart, and after a refusal
 * because the phase changed (PHASE_RESTARTED, PHASE_NOT_CURRENT), the
 * activity is read again (store.followCorrection). Never throws.
 * @param {object} options
 * @param {ReturnType<import('./correctionsApi.js').createCorrectionsApi>} options.api
 * @param {object} options.store - The activity's store.
 * @param {number} options.phaseId - The current phase's id.
 * @param {string|null} options.reason - The teacher's note.
 * @param {string|null} options.expectedStartedAt
 * @returns {Promise<{ ok: boolean, status: number, code: string|null, data: object|null }>}
 *     `code` is the server's refusal code, or NO_PHASE_CLOCK, with nothing
 *     sent, without `expectedStartedAt`.
 */
export async function restartPhase({ api, store, phaseId, reason = null, expectedStartedAt = null }) {
  if (typeof expectedStartedAt !== 'string' || Number.isNaN(Date.parse(expectedStartedAt))) {
    return { ok: false, status: 0, code: 'NO_PHASE_CLOCK', data: null };
  }

  const outcome = await api.restartPhase(store.sessionId, phaseId, { reason, expectedStartedAt });
  if (outcome.ok || PHASE_CHANGED_CODES.has(outcome.code)) {
    await store.followCorrection({ restartedPhaseId: phaseId });
  }
  return outcome;
}

/**
 * What a restart of phase `phaseId` moves to the superseded run: its
 * responses with every iteration, the participants who gave them and the
 * messages of its chat rooms (restartImpact). The responses and counts are
 * read from the server first; when that fails, the ones the store holds are
 * counted.
 * @param {object} options
 * @param {ReturnType<import('./correctionsApi.js').createCorrectionsApi>} options.api
 * @param {object} options.store - The activity's store.
 * @param {number} options.phaseId
 * @returns {Promise<{ responses: number, participants: number, messages: number }>}
 */
export async function readRestartImpact({ api, store, phaseId }) {
  const outcome = await api.readRestartInputs(store.sessionId, phaseId);
  if (outcome.ok) {
    return restartImpact(
      { descriptor: { id: phaseId }, chatMessageCount: outcome.data.chatMessageCount },
      outcome.data.responses
    );
  }
  const state = store.getState();
  return restartImpact(
    { descriptor: { id: phaseId }, chatMessageCount: state.phaseExtras[phaseId]?.chatMessageCount ?? [] },
    state.responses
  );
}
