import { itemInstanceIdOf } from '@ethicapp/shared/participant-items/phaseItems.js';

/**
 * Corrections and restarts of a running activity in the student app (epic
 * #1414, #1422), with no React and no socket of its own:
 * hooks/useActivityRealtimeSync.js feeds `createActivityChangeSync` the
 * `onItemsCorrected` and `onPhaseTransition` events
 * (ethicapp/backend/sockets/student.socket.js documents both), and
 * hooks/useActivityChangeNotices.js keeps the notices it shows.
 *
 * - `onItemsCorrected` with a `phaseId` reloads the activity's state,
 *   flushing the server's caches, since an earlier phase's item text also
 *   shows among the previous responses of a later one. Only a correction of
 *   the phase that is current in the reloaded state shows a notice. A correction of a phase not started
 *   yet (`phaseId` null) changes nothing a participant sees, and is ignored.
 *   Drafts keep their text: they are keyed by item instance id, which a
 *   correction keeps.
 * - `onPhaseTransition` with reason "restart" reloads; when the restarted
 *   phase is still current in the reloaded state, it shows the restart
 *   notice and tells the page, which drops the drafts of instances the
 *   phase no longer lists. The phase clock
 *   (phaseClockTracker.js) and the deadline sender (deadlineDraftSender.js)
 *   handle the restart themselves.
 * - Any other transition clears the notices at once: they spoke of a phase
 *   that is over. A restart clears them once it applies: they spoke of a
 *   run that is gone.
 */

export const PHASE_RESTART_REASON = 'restart';

export const ACTIVITY_NOTICE_KINDS = Object.freeze({
  QUESTION_CORRECTED: 'questionCorrected',
  QUESTIONS_CORRECTED: 'questionsCorrected',
  INSTRUCTIONS_CORRECTED: 'instructionsCorrected',
  PHASE_RESTARTED: 'phaseRestarted'
});

// The words and look of each kind of notice, with the app's alert styles.
const NOTICE_STYLES = Object.freeze({
  [ACTIVITY_NOTICE_KINDS.QUESTION_CORRECTED]: {
    messageKey: 'activityChanges.questionCorrected',
    tone: 'info',
    iconClass: 'fa-solid fa-pen-to-square'
  },
  [ACTIVITY_NOTICE_KINDS.QUESTIONS_CORRECTED]: {
    messageKey: 'activityChanges.questionsCorrected',
    tone: 'info',
    iconClass: 'fa-solid fa-pen-to-square'
  },
  [ACTIVITY_NOTICE_KINDS.INSTRUCTIONS_CORRECTED]: {
    messageKey: 'activityChanges.instructionsCorrected',
    tone: 'info',
    iconClass: 'fa-solid fa-pen-to-square'
  },
  [ACTIVITY_NOTICE_KINDS.PHASE_RESTARTED]: {
    messageKey: 'activityChanges.phaseRestarted',
    tone: 'warning',
    iconClass: 'fa-solid fa-rotate-left'
  }
});

// The newest notices kept on the page.
export const MAX_ACTIVITY_NOTICES = 3;

function positiveInteger(value) {
  const number = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isInteger(number) && number > 0
    ? number
    : null;
}

function isOtherSession(payload, sessionId) {
  const payloadSessionId = positiveInteger(payload?.sessionId);
  return payloadSessionId !== null && payloadSessionId !== positiveInteger(sessionId);
}

/** Whether an `onPhaseTransition` payload is a restart of the current phase. */
export function isPhaseRestart(payload) {
  return payload?.reason === PHASE_RESTART_REASON;
}

function notice(kind, payload, extra = {}) {
  return {
    kind,
    phaseId: positiveInteger(payload?.phaseId),
    phaseNumber: positiveInteger(payload?.phaseNumber),
    ...extra
  };
}

/**
 * The notices of an `onItemsCorrected` payload: one for corrected items,
 * one for corrected instructions.
 *
 * @param {{ phaseId: number, phaseNumber: number, items: Array<{ itemInstanceId: number }>, instructionsCorrected: boolean }} payload
 * @returns {Array<{ kind: string, phaseId: number, phaseNumber: number|null, count?: number }>}
 */
export function correctionNotices(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const count = new Set(items.map(itemInstanceIdOf).filter((id) => id !== null)).size;
  const notices = [];

  if (count === 1) notices.push(notice(ACTIVITY_NOTICE_KINDS.QUESTION_CORRECTED, payload));
  if (count > 1) notices.push(notice(ACTIVITY_NOTICE_KINDS.QUESTIONS_CORRECTED, payload, { count }));
  if (payload?.instructionsCorrected === true) {
    notices.push(notice(ACTIVITY_NOTICE_KINDS.INSTRUCTIONS_CORRECTED, payload));
  }
  return notices;
}

/** The notice of a restart of the phase in an `onPhaseTransition` payload. */
export function restartNotice(payload) {
  return notice(ACTIVITY_NOTICE_KINDS.PHASE_RESTARTED, payload);
}

function noticeKey({ kind, phaseId }) {
  return `${kind}:${phaseId ?? ''}`;
}

/**
 * The notices with `incoming` added: a notice of the same kind and phase is
 * replaced, so a second correction says it again instead of piling up. Each
 * added notice gets a new `id`, newest last; only the
 * MAX_ACTIVITY_NOTICES newest are kept.
 *
 * @param {Array<object>} notices
 * @param {Array<object>} incoming
 * @returns {Array<object>}
 */
export function withActivityNotices(notices, incoming) {
  const current = Array.isArray(notices) ? notices : [];
  const added = Array.isArray(incoming) ? incoming.filter(Boolean) : [];
  if (added.length === 0) return current;

  let lastId = current.reduce((max, entry) => Math.max(max, entry.id ?? 0), 0);
  const addedKeys = new Set(added.map(noticeKey));
  return [
    ...current.filter((entry) => !addedKeys.has(noticeKey(entry))),
    ...added.map((entry) => {
      lastId += 1;
      return { ...entry, id: lastId };
    })
  ].slice(-MAX_ACTIVITY_NOTICES);
}

/** The notices without the one the participant dismissed. */
export function withoutActivityNotice(notices, id) {
  const current = Array.isArray(notices) ? notices : [];
  return current.some((entry) => entry.id === id) ? current.filter((entry) => entry.id !== id) : current;
}

/**
 * What the page shows of the notices: one polite status region
 * (`role="status"`) that stays mounted, so a screen reader says each notice
 * as it appears, and each notice's text, alert tone, icon and the label of
 * its dismiss button.
 *
 * @param {Array<object>} notices
 * @param {(key: string, params?: object) => string} t
 * @returns {{ role: string, notices: Array<{ id: number, text: string, tone: string, iconClass: string, dismissLabel: string }> }}
 */
export function activityNoticesView(notices, t) {
  const current = Array.isArray(notices) ? notices : [];
  return {
    role: 'status',
    notices: current
      .filter((entry) => Object.hasOwn(NOTICE_STYLES, entry?.kind))
      .map((entry) => {
        const style = NOTICE_STYLES[entry.kind];
        return {
          id: entry.id,
          text: t(style.messageKey, { number: entry.phaseNumber ?? '', count: entry.count ?? '' }),
          tone: style.tone,
          iconClass: style.iconClass,
          dismissLabel: t('activityChanges.dismissNotice')
        };
      })
  };
}

/** The phase `phaseId` of a full_state, or null. */
export function phaseOfState(fullState, phaseId) {
  const id = positiveInteger(phaseId);
  const phases = Array.isArray(fullState?.phases) ? fullState.phases : [];
  return id === null ? null : phases.find((phase) => positiveInteger(phase?.id) === id) ?? null;
}

/** The current phase id of a full_state, or null. */
export function currentPhaseIdOfState(fullState) {
  return positiveInteger(fullState?.descriptor?.currentPhaseId);
}

/**
 * Events can arrive out of order: a restart of phase X right before the
 * start of phase Y may reach the page after Y's transition (wave 2 review of
 * epic #1414). So what a restart or a correction shows is decided once the
 * reload it triggers is back, from the reloaded state: only when its
 * current phase is the event's phase, and only when no other transition
 * arrived in the meantime. Otherwise the reloaded state is kept, with no
 * notice and no draft dropped.
 *
 * @param {object} options
 * @param {number} options.sessionId
 * @param {() => Promise<object|null>} options.reloadAfterTransition - The
 *     reload a transition makes; resolves to the reloaded full_state.
 * @param {() => Promise<object|null>} options.reloadAfterCorrection - Reloads
 *     the activity's state with `invalidate=true`; resolves to it.
 * @param {(notices: Array<object>) => void} options.showNotices
 * @param {() => void} options.clearNotices
 * @param {(restart: { phaseId: number, phase: object|null }) => void} [options.phaseRestartReloaded]
 *     The restarted phase as reloaded, still the current phase; `phase` is
 *     null when the state does not list it.
 * @param {() => void} [options.contentChanged] - A correction changed text
 *     that other loads of the page show (an earlier phase's previous
 *     responses).
 * @param {(error: unknown) => void} [options.onError]
 */
export function createActivityChangeSync({
  sessionId,
  reloadAfterTransition,
  reloadAfterCorrection,
  showNotices,
  clearNotices,
  phaseRestartReloaded = () => {},
  contentChanged = () => {},
  onError = () => {}
}) {
  // Counts the transitions seen, so a reload can tell one came after it.
  let transitions = 0;

  function stillCurrent(fullState, phaseId, seen) {
    return seen === transitions && currentPhaseIdOfState(fullState) === phaseId;
  }

  return {
    /** An `onPhaseTransition` event `{ sessionId, phaseId, phaseNumber, reason }`. */
    phaseTransition(payload) {
      if (isOtherSession(payload, sessionId)) return Promise.resolve();

      const restartedPhaseId = isPhaseRestart(payload) ? positiveInteger(payload?.phaseId) : null;
      // A restart may be late; another transition moved the phase on.
      if (restartedPhaseId === null) clearNotices();
      transitions += 1;
      const seen = transitions;

      return Promise.resolve()
        .then(() => reloadAfterTransition())
        .then((fullState) => {
          if (restartedPhaseId === null || !stillCurrent(fullState, restartedPhaseId, seen)) return;
          clearNotices();
          showNotices([restartNotice(payload)]);
          phaseRestartReloaded({ phaseId: restartedPhaseId, phase: phaseOfState(fullState, restartedPhaseId) });
        })
        .catch(onError);
    },

    /** An `onItemsCorrected` event `{ sessionId, phaseId, phaseNumber, items, instructionsCorrected }`. */
    itemsCorrected(payload) {
      const phaseId = positiveInteger(payload?.phaseId);
      if (isOtherSession(payload, sessionId) || phaseId === null) return Promise.resolve();

      contentChanged();
      const seen = transitions;

      return Promise.resolve()
        .then(() => reloadAfterCorrection())
        .then((fullState) => {
          if (stillCurrent(fullState, phaseId, seen)) showNotices(correctionNotices(payload));
        })
        .catch(onError);
    }
  };
}
