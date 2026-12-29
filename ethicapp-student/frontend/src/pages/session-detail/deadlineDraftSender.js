import { DRAFT_OUTCOMES, sanitizeOutcomes } from '../../utils/phaseDrafts.js';
import { itemInstanceIdOf, phaseItems } from '@ethicapp/shared/participant-items/phaseItems.js';

export { DRAFT_OUTCOMES };

/**
 * Sends a student's unsent answers when a hard-mode phase runs out of time
 * (epic #1105, #1118), with no React and no socket of its own: the hook
 * (hooks/useDeadlineDraftSender.js) feeds it the phase clock's snapshots
 * (phaseClockTracker.js) and the `onPhaseTransition` events, and shows what
 * it reports.
 *
 * When it sends, always to the phase whose time ran out:
 *
 * - `beforeDeadline`: `leadMs` before the deadline of a hard-mode phase,
 *   while the phase is still current;
 * - `deadline`: at 00:00. On the last phase of a hard-mode activity, which
 *   stays current until the teacher finishes the activity, this is the one
 *   that matters; on the others it covers a missed transition event;
 * - `transition`: on `onPhaseTransition` with reason "deadline", addressed
 *   to the phase before the new one, inside the server's grace window for
 *   answers to the previous phase (15 s, #1114).
 *
 * Each trigger sends the drafts that differ from the stored answer and that
 * the server would accept (`collectUnsent`). It never sends in soft mode, in
 * mode "none", for a phase without a deadline, or after a teacher's advance
 * (any other reason), which the server refuses. A page that starts watching
 * a deadline already passed (a reload after 00:00) sends nothing for it.
 *
 * No answer is sent twice: an item with a send in flight (automatic or the
 * student's own, `trackManual`) is skipped, and so is a response body
 * already sent with the same content while the page has not reloaded the
 * stored answers yet. A failed send is tried again only by a later trigger of
 * the same phase (a network failure before the deadline, sent again at
 * 00:00), never in a loop; after the transition nothing is left to try.
 *
 * A restart of the phase (`phaseRestarted`, epic #1414) replaces its item
 * instances: the old run's deadline is no longer watched, its outcomes are
 * forgotten, and no draft keyed by one of the old instance ids is ever sent
 * again, whether a trigger collects it later or a send of it was already
 * on its way to `submit` when the restart was applied. A send of the old run
 * that settles after the restart reports nothing.
 *
 * The page applies a restart only once it reloaded the phase and found it
 * still current (createPhaseRestartRetirement()): the restart event only
 * stops watching the phase's deadline at once (`stopWatching`). A restart
 * event that arrives late, after the activity moved on, then retires
 * nothing, and a transition's send of the phase's drafts goes on.
 *
 * Timers and the clock are injectable for tests.
 */

export const DEADLINE_DRAFT_SENDER_DEFAULTS = Object.freeze({
  leadMs: 10000,
  // A deadline read again moves by a few milliseconds with the server
  // offset; one that moves later by more than this was extended.
  extensionToleranceMs: 2000
});

export const DRAFT_SEND_TRIGGERS = Object.freeze({
  BEFORE_DEADLINE: 'beforeDeadline',
  DEADLINE: 'deadline',
  TRANSITION: 'transition',
  // Not a send: the student's own submit removed an outcome.
  MANUAL: 'manual'
});

// The reason of a kept draft whose send failed; a draft the server would
// refuse is kept with its ANSWER_PROBLEMS reason instead.
export const SEND_FAILED = 'sendFailed';

const DEADLINE_TRANSITION_REASON = 'deadline';
const RESTART_TRANSITION_REASON = 'restart';

// A send of an item instance a restart replaced, stopped before `submit`.
class RetiredItemError extends Error {}

function positiveInteger(value) {
  const number = Number(value);
  return value !== null && value !== undefined && Number.isInteger(number) && number > 0 ? number : null;
}

// A response body as sent: the item type's body builder always writes its
// keys in the same order, so equal bodies give equal fingerprints.
function fingerprint(body) {
  return JSON.stringify(body ?? null);
}

/**
 * @param {object} options
 * @param {(phaseId: number) => Array<{ itemInstanceId: number, body: object|null, problem: string|null }>} options.collectUnsent
 *     The phase's answers that differ from the stored ones, with the
 *     response body to send (phaseDrafts.js, `unsentDrafts`).
 * @param {(payload: { phaseId: number, itemInstanceId: number, body: object }) => Promise<unknown>} options.submit
 *     POST /activities/:id/response; rejects when the server refuses.
 * @param {(sent: { phaseId: number, itemInstanceIds: number[] }) => Promise<unknown>|void} [options.afterSent]
 *     After a trigger sent at least one answer: reload the stored answers.
 * @param {(report: { phaseId: number, outcomes: object, final: boolean, trigger: string }) => void} [options.onOutcome]
 *     Every automatic outcome of the phase so far, by item instance id
 *     (`{ status, reason }`, DRAFT_OUTCOMES): when a trigger starts sending,
 *     once it is done, and when the student's own submit replaces one.
 *     `final` is true when the deadline and transition triggers are done.
 *     Only those record a draft as kept: before the deadline the student
 *     may still finish it.
 * @param {(phaseId: number) => object} [options.loadOutcomes]
 *     The outcomes the phase already had, by item instance id (kept on the device
 *     across reloads, phaseDrafts.js `createDraftOutcomeStore`).
 * @param {(error: unknown) => void} [options.onError]
 */
export function createDeadlineDraftSender({
  collectUnsent,
  submit,
  afterSent = () => {},
  onOutcome = () => {},
  loadOutcomes = () => ({}),
  onError = () => {},
  timers = { setTimeout: (...args) => setTimeout(...args), clearTimeout: (id) => clearTimeout(id) },
  now = () => Date.now(),
  options = {}
}) {
  const { leadMs, extensionToleranceMs } = { ...DEADLINE_DRAFT_SENDER_DEFAULTS, ...options };

  // The hard deadline being watched: { phaseId, deadlineAt }.
  let watched = null;
  let beforeTimer = null;
  let deadlineTimer = null;
  let disposed = false;

  // The deadline each trigger last fired for, by phase.
  const fired = new Map();
  const handledTransitions = new Set();
  // Sends in flight by `${phaseId}:${itemInstanceId}`, and the body last sent.
  const inFlight = new Map();
  const sentContent = new Map();
  const pendingByPhase = new Map();
  const outcomesByPhase = new Map();
  // Item instance ids of runs a restart replaced, by phase; and each
  // phase's run, counted from 0, so work of an old run can tell.
  const retiredByPhase = new Map();
  const runByPhase = new Map();

  function clearTimer(id) {
    if (id !== null) timers.clearTimeout(id);
    return null;
  }

  function unwatch() {
    beforeTimer = clearTimer(beforeTimer);
    deadlineTimer = clearTimer(deadlineTimer);
    watched = null;
  }

  function firedFor(phaseId, trigger, deadlineAt) {
    const last = fired.get(phaseId)?.[trigger];
    return Number.isFinite(last) && deadlineAt <= last + extensionToleranceMs;
  }

  function markFired(phaseId, trigger, deadlineAt) {
    fired.set(phaseId, { ...(fired.get(phaseId) ?? {}), [trigger]: deadlineAt });
  }

  function itemKey(phaseId, itemInstanceId) {
    return `${phaseId}:${itemInstanceId}`;
  }

  function isRetired(phaseId, itemInstanceId) {
    return retiredByPhase.get(phaseId)?.has(itemInstanceId) === true;
  }

  function runOf(phaseId) {
    return runByPhase.get(phaseId) ?? 0;
  }

  function outcomesFor(phaseId) {
    if (!outcomesByPhase.has(phaseId)) {
      let initial = {};
      try {
        initial = loadOutcomes(phaseId) ?? {};
      } catch (error) {
        onError(error);
      }
      outcomesByPhase.set(phaseId, new Map(
        Object.entries(initial).map(([itemInstanceId, outcome]) => [Number(itemInstanceId), outcome])
      ));
    }
    return outcomesByPhase.get(phaseId);
  }

  function report(phaseId, final, trigger) {
    onOutcome({
      phaseId,
      outcomes: Object.fromEntries(outcomesFor(phaseId)),
      final,
      trigger
    });
  }

  function track(phaseId, key, promise) {
    inFlight.set(key, (inFlight.get(key) ?? 0) + 1);
    if (!pendingByPhase.has(phaseId)) pendingByPhase.set(phaseId, new Set());
    const pending = pendingByPhase.get(phaseId);
    const tracked = promise.finally(() => {
      const count = (inFlight.get(key) ?? 1) - 1;
      if (count > 0) inFlight.set(key, count);
      else inFlight.delete(key);
      pending.delete(tracked);
    });
    pending.add(tracked);
    return tracked;
  }

  // Before the deadline a failed send is not reported as kept: the student
  // is still at work, and the 00:00 trigger tries again.
  function sendOne(phaseId, itemInstanceId, body, final) {
    const key = itemKey(phaseId, itemInstanceId);
    const content = fingerprint(body);
    const outcomes = outcomesFor(phaseId);
    const previous = outcomes.get(itemInstanceId);
    outcomes.set(itemInstanceId, { status: DRAFT_OUTCOMES.SENDING, reason: null });
    const request = Promise.resolve()
      .then(() => {
        // A restart that arrived before the request left: the instance is
        // gone, and the server would only refuse it.
        if (isRetired(phaseId, itemInstanceId)) throw new RetiredItemError();
        return submit({ phaseId, itemInstanceId, body });
      })
      .then(() => {
        sentContent.set(key, content);
        outcomes.set(itemInstanceId, { status: DRAFT_OUTCOMES.SENT, reason: null });
        return true;
      }, (error) => {
        if (error instanceof RetiredItemError) {
          outcomes.delete(itemInstanceId);
          return false;
        }
        if (final) outcomes.set(itemInstanceId, { status: DRAFT_OUTCOMES.KEPT, reason: SEND_FAILED });
        else if (previous) outcomes.set(itemInstanceId, previous);
        else outcomes.delete(itemInstanceId);
        if (!disposed) onError(error);
        return false;
      });
    return track(phaseId, key, request);
  }

  async function sendPhase(phaseId, trigger) {
    const run = runOf(phaseId);
    let drafts = [];
    try {
      drafts = collectUnsent(phaseId) ?? [];
    } catch (error) {
      onError(error);
    }
    // The page may still list the old run's items until it reloads.
    drafts = drafts.filter(({ itemInstanceId }) => !isRetired(phaseId, itemInstanceId));

    const final = trigger !== DRAFT_SEND_TRIGGERS.BEFORE_DEADLINE;
    const outcomes = outcomesFor(phaseId);
    const unsentItemIds = new Set(drafts.map(({ itemInstanceId }) => itemInstanceId));
    // A draft kept earlier that is no longer unsent (the student submitted
    // it, or undid the change) has nothing left to report.
    [...outcomes.entries()].forEach(([itemInstanceId, outcome]) => {
      if (outcome.status === DRAFT_OUTCOMES.KEPT && !unsentItemIds.has(itemInstanceId)) {
        outcomes.delete(itemInstanceId);
      }
    });

    const sends = [];
    drafts.forEach(({ itemInstanceId, body, problem }) => {
      const key = itemKey(phaseId, itemInstanceId);
      if (inFlight.has(key) || (!problem && sentContent.get(key) === fingerprint(body))) return;

      if (problem || !body) {
        // Only once time ran out: before, the student may still finish it.
        if (final) outcomes.set(itemInstanceId, { status: DRAFT_OUTCOMES.KEPT, reason: problem });
        return;
      }
      sends.push(sendOne(phaseId, itemInstanceId, body, final).then((ok) => (ok ? itemInstanceId : null)));
    });

    // The page says which answers are on their way.
    if (sends.length > 0) report(phaseId, false, trigger);

    const sentItemIds = (await Promise.all(sends)).filter((itemInstanceId) => itemInstanceId !== null);
    // Sends started earlier, by another trigger or the student, settle too
    // before the outcome is reported.
    await Promise.allSettled([...(pendingByPhase.get(phaseId) ?? [])]);
    if (disposed || runOf(phaseId) !== run) return;

    if (sentItemIds.length > 0) {
      try {
        await afterSent({ phaseId, itemInstanceIds: sentItemIds });
      } catch (error) {
        onError(error);
      }
      if (disposed || runOf(phaseId) !== run) return;
    }

    report(phaseId, final, trigger);
  }

  function fire(trigger) {
    if (disposed || !watched) return Promise.resolve();
    const { phaseId, deadlineAt } = watched;
    if (firedFor(phaseId, trigger, deadlineAt)) return Promise.resolve();
    markFired(phaseId, trigger, deadlineAt);
    return sendPhase(phaseId, trigger);
  }

  function watch(phaseId, deadlineAt) {
    unwatch();
    watched = { phaseId, deadlineAt };
    const untilDeadline = deadlineAt - now();

    if (untilDeadline <= 0) {
      // The page saw this deadline only after it passed (a reload after
      // 00:00): what was typed before is not sent for the student.
      markFired(phaseId, DRAFT_SEND_TRIGGERS.BEFORE_DEADLINE, deadlineAt);
      markFired(phaseId, DRAFT_SEND_TRIGGERS.DEADLINE, deadlineAt);
      return;
    }

    if (!firedFor(phaseId, DRAFT_SEND_TRIGGERS.BEFORE_DEADLINE, deadlineAt)) {
      beforeTimer = timers.setTimeout(() => {
        beforeTimer = null;
        fire(DRAFT_SEND_TRIGGERS.BEFORE_DEADLINE);
      }, Math.max(0, untilDeadline - leadMs));
    }
    if (!firedFor(phaseId, DRAFT_SEND_TRIGGERS.DEADLINE, deadlineAt)) {
      deadlineTimer = timers.setTimeout(() => {
        deadlineTimer = null;
        fire(DRAFT_SEND_TRIGGERS.DEADLINE);
      }, untilDeadline);
    }
  }

  return {
    /**
     * A phase clock snapshot (HIDDEN_TIMER_SNAPSHOT in phaseClockTracker.js
     * documents it). Only an enforced deadline is watched.
     */
    timerChanged(snapshot) {
      if (disposed) return;
      const phaseId = positiveInteger(snapshot?.phaseId);
      const deadlineAt = Number.isFinite(snapshot?.deadlineAt) ? snapshot.deadlineAt : null;

      if (snapshot?.hardDeadline !== true || phaseId === null || deadlineAt === null) {
        unwatch();
        return;
      }

      const sameDeadline = watched
        && watched.phaseId === phaseId
        && Math.abs(watched.deadlineAt - deadlineAt) <= extensionToleranceMs;
      if (!sameDeadline) watch(phaseId, deadlineAt);

      // A timer that a background tab held back: the snapshot already says 00:00.
      if (snapshot.deadlineReached === true) fire(DRAFT_SEND_TRIGGERS.DEADLINE);
    },

    /**
     * An `onPhaseTransition` event `{ sessionId, phaseId, phaseNumber, reason }`,
     * with the id of the phase before the new one (the one the server lets
     * answers reach for a while), or null when the page does not know it.
     */
    phaseTransition(payload, previousPhaseId) {
      if (disposed) return Promise.resolve();
      const phaseId = positiveInteger(payload?.phaseId);

      // A restart concerns its own phase only (stopWatching, phaseRestarted):
      // one that arrives late leaves the current phase's deadline watched.
      if (payload?.reason === RESTART_TRANSITION_REASON) return Promise.resolve();

      // The watched deadline belongs to a phase that is over.
      if (watched && watched.phaseId !== phaseId) unwatch();

      if (payload?.reason !== DEADLINE_TRANSITION_REASON) return Promise.resolve();
      if (phaseId !== null) {
        if (handledTransitions.has(phaseId)) return Promise.resolve();
        handledTransitions.add(phaseId);
      }

      const previous = positiveInteger(previousPhaseId);
      if (previous === null || previous === phaseId) return Promise.resolve();
      return sendPhase(previous, DRAFT_SEND_TRIGGERS.TRANSITION);
    },

    /**
     * An `onPhaseTransition` event with reason "restart" for `phaseId`
     * (epic #1414), with the item instance ids of the run it replaced: the
     * ones the page lists for the phase and those its drafts are keyed by.
     * Those are never sent again. The phase's deadline is watched afresh
     * from the next clock snapshot, and its outcomes start from nothing.
     */
    phaseRestarted(phaseId, retiredItemInstanceIds = []) {
      const id = positiveInteger(phaseId);
      if (disposed || id === null) return;

      const retired = retiredByPhase.get(id) ?? new Set();
      [...retiredItemInstanceIds].map(positiveInteger)
        .filter((itemInstanceId) => itemInstanceId !== null)
        .forEach((itemInstanceId) => retired.add(itemInstanceId));
      retiredByPhase.set(id, retired);
      runByPhase.set(id, runOf(id) + 1);

      if (watched?.phaseId === id) unwatch();
      fired.delete(id);
      outcomesByPhase.delete(id);
    },

    /**
     * A restart of `phaseId` was announced (epic #1414): its deadline, the
     * old run's, is no longer watched. A clock snapshot of the new run
     * watches the phase again. Nothing else changes until phaseRestarted().
     */
    stopWatching(phaseId) {
      const id = positiveInteger(phaseId);
      if (disposed || id === null) return;
      if (watched?.phaseId === id) unwatch();
    },

    /**
     * The phase as the page loaded it after its restart: an instance it
     * lists belongs to the new run, so it is never taken for an old one.
     */
    phaseReloaded(phaseId, itemInstanceIds = []) {
      const retired = retiredByPhase.get(positiveInteger(phaseId));
      if (!retired) return;
      [...itemInstanceIds].map(positiveInteger).forEach((itemInstanceId) => retired.delete(itemInstanceId));
    },

    /**
     * The student's own submit of `payload` `{ phaseId, itemInstanceId,
     * body }`, made by `send`, which resolves to `{ ok }`. While it runs no
     * automatic send of that item starts; once accepted, the same body is
     * not sent again.
     */
    trackManual(payload, send) {
      const phaseId = positiveInteger(payload?.phaseId);
      const itemInstanceId = positiveInteger(payload?.itemInstanceId);
      const request = Promise.resolve().then(send);
      if (phaseId === null || itemInstanceId === null) return request;

      const key = itemKey(phaseId, itemInstanceId);
      const content = fingerprint(payload.body);
      return track(phaseId, key, request.then((result) => {
        if (result?.ok) {
          sentContent.set(key, content);
          // Submitted by the student, not for them: nothing left to report.
          if (outcomesFor(phaseId).delete(itemInstanceId) && !disposed) {
            report(phaseId, false, DRAFT_SEND_TRIGGERS.MANUAL);
          }
        }
        return result;
      }));
    },

    dispose() {
      disposed = true;
      unwatch();
    }
  };
}

/**
 * The item instance ids of a phase's run that a restart replaced: those the
 * page lists for the phase and those the phase's drafts are keyed by.
 *
 * @param {object|null} phase - The phase of full_state as the page holds it.
 * @param {object|null} drafts - The phase's drafts, by item instance id.
 * @returns {number[]}
 */
export function restartedRunItemIds(phase, drafts) {
  const ids = new Set(phaseItems(phase).map(itemInstanceIdOf));
  Object.keys(drafts ?? {}).map(positiveInteger)
    .filter((id) => id !== null)
    .forEach((id) => ids.add(id));
  return [...ids].sort((left, right) => left - right);
}

/**
 * What the page does with the restarts of phases (epic #1414), between the
 * `onPhaseTransition` event with reason "restart" and the reload that
 * follows it:
 *
 * - `restartAnnounced(phaseId, heldItemInstanceIds)`, on the event: the
 *   phase's deadline is no longer watched, and the item instance ids the
 *   page holds for the phase (restartedRunItemIds()) are kept;
 * - `restartReloaded(phaseId, reloadedItemInstanceIds)`, once the reload
 *   found the restarted phase still current: the kept ids are retired
 *   (phaseRestarted()) and those the reloaded phase lists are not
 *   (phaseReloaded()). It returns true when a restart was applied, so the
 *   page clears the phase's outcomes then.
 *
 * A restart event that arrives after the activity moved to another phase is
 * never reloaded as current, so nothing of that phase is retired: a deadline
 * transition may be sending its drafts (wave 3 review L2).
 *
 * @param {ReturnType<typeof createDeadlineDraftSender>} sender
 */
export function createPhaseRestartRetirement(sender) {
  const heldByPhase = new Map();

  return {
    restartAnnounced(phaseId, heldItemInstanceIds = []) {
      const id = positiveInteger(phaseId);
      if (id === null) return;
      const held = heldByPhase.get(id) ?? new Set();
      [...heldItemInstanceIds].map(positiveInteger)
        .filter((itemInstanceId) => itemInstanceId !== null)
        .forEach((itemInstanceId) => held.add(itemInstanceId));
      heldByPhase.set(id, held);
      sender.stopWatching(id);
    },

    restartReloaded(phaseId, reloadedItemInstanceIds = []) {
      const id = positiveInteger(phaseId);
      if (id === null || !heldByPhase.has(id)) return false;
      const held = heldByPhase.get(id);
      heldByPhase.delete(id);
      sender.phaseRestarted(id, [...held]);
      sender.phaseReloaded(id, reloadedItemInstanceIds);
      return true;
    }
  };
}

/**
 * A phase's outcome record without the outcomes of item instances the phase
 * no longer lists, or null when none remains (wave 3 review L3): a restart
 * the page never saw left the old run's outcomes on the device. A phase that
 * lists no items yet keeps the record as it is.
 *
 * @param {{ tasks: object, final: boolean, dismissed: boolean }|null} record
 * @param {object|null} phase - A phase of full_state, with `tasks`.
 * @returns {{ tasks: object, final: boolean, dismissed: boolean }|null}
 */
export function outcomeRecordOfPhaseItems(record, phase) {
  if (!record) return null;
  const ids = new Set(phaseItems(phase).map(itemInstanceIdOf));
  if (ids.size === 0) return record;
  const entries = Object.entries(record.tasks ?? {});
  const tasks = Object.fromEntries(entries.filter(([itemInstanceId]) => ids.has(Number(itemInstanceId))));
  if (Object.keys(tasks).length === 0) return null;
  return Object.keys(tasks).length === entries.length ? record : { ...record, tasks };
}

/** The phase the server lets answers reach after an advance to `phaseNumber`: the highest-numbered one before it. */
export function previousPhaseId(phases, phaseNumber) {
  const number = Number(phaseNumber);
  if (!Array.isArray(phases) || !Number.isInteger(number) || number <= 1) return null;

  const previous = phases
    .filter((phase) => Number.isInteger(Number(phase?.number)) && Number(phase.number) < number)
    .sort((left, right) => Number(right.number) - Number(left.number))[0];
  const id = Number(previous?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** The page notice for a phase's outcomes once its time ran out, or null when nothing was pending. */
export function deadlineNoticeFor(phaseId, phaseNumber, outcomes) {
  const statuses = Object.values(outcomes ?? {}).map((outcome) => outcome?.status);
  const sent = statuses.filter((status) => status === DRAFT_OUTCOMES.SENT).length;
  const kept = statuses.filter((status) => status === DRAFT_OUTCOMES.KEPT).length;
  return sent + kept > 0 ? { phaseId, phaseNumber, sent, kept } : null;
}

function sameCounts(left, right) {
  const a = deadlineNoticeFor(0, null, left);
  const b = deadlineNoticeFor(0, null, right);
  return (a?.sent ?? 0) === (b?.sent ?? 0) && (a?.kept ?? 0) === (b?.kept ?? 0);
}

/**
 * What the page keeps of a phase after a report of the sender: the
 * outcomes, `final` once the phase's time ran out, and `dismissed` while
 * the student has closed a notice that still says the same.
 *
 * @param {{ tasks: object, final: boolean, dismissed: boolean }|null} previous
 * @param {{ outcomes: object, final: boolean }} report
 */
export function nextOutcomeRecord(previous, report) {
  const tasks = { ...(report?.outcomes ?? {}) };
  return {
    tasks,
    final: previous?.final === true || report?.final === true,
    dismissed: previous?.dismissed === true && sameCounts(previous.tasks, tasks)
  };
}

/** A record as kept on the device: settled outcomes only. */
export function storedOutcomeRecord(record) {
  return { ...record, tasks: sanitizeOutcomes(record?.tasks) };
}

/**
 * The page notice: the latest phase, by number, whose time ran out with
 * answers sent or kept, unless the student closed it.
 *
 * @param {object} recordsByPhaseId - nextOutcomeRecord()s by phase id.
 * @param {Array<{ id: number, number: number }>} phases
 * @returns {{ phaseId: number, phaseNumber: number|null, sent: number, kept: number }|null}
 */
export function noticeFromRecords(recordsByPhaseId, phases) {
  const numberOf = (phaseId) => {
    const phase = Array.isArray(phases) ? phases.find((candidate) => Number(candidate?.id) === Number(phaseId)) : null;
    const number = Number(phase?.number);
    return Number.isInteger(number) && number > 0 ? number : null;
  };

  return Object.entries(recordsByPhaseId ?? {})
    .filter(([, record]) => record?.final === true && record.dismissed !== true)
    .map(([phaseId, record]) => deadlineNoticeFor(Number(phaseId), numberOf(phaseId), record.tasks))
    .filter(Boolean)
    .sort((left, right) => (right.phaseNumber ?? 0) - (left.phaseNumber ?? 0))[0] ?? null;
}
