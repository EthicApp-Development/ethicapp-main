// The live state of one open activity for the React dashboard (#1526, epic
// #1502): a port of the AngularJS ActivityStateService
// (ethicapp/frontend/assets/js/services/activity-state.service.js) and of
// the loading and event handling of its DashboardController, on the shared
// helpers of ethicapp/frontend/assets/js/helpers/.
//
// The store is plain JavaScript, with no React: `getState()` and
// `subscribe(listener)` for useSyncExternalStore, `onNotice(listener)` for
// what the page reacts to once (a phase to move to, a resync), and the
// actions. `start()` loads the activity, holds its session room on the
// /teacher socket and follows the room's events; the function it returns
// stops following them and keeps the data.
//
// The state is a frozen snapshot, replaced on each change, with the
// server's data as each endpoint gives it:
//
//     { sessionId, status, error, users, descriptor, phases, responses,
//       phaseExtras: { [phaseId]: { groups, chatMessageCount } },
//       clock, pseudonyms, deadlineReached,
//       pending: { nextPhase, finish } }
//
// `phaseExtras` holds a team phase's groups and chat message counts, read
// when the phase first shows and again after each event that may change
// them. The response tables are built from it by selectors.js.
//
// As in ActivityStateService, the reads that follow a phase transition, a
// correction, a finish or a reconnect run one at a time, so each new phase
// is read once; this dashboard's own phase start holds the transition event
// it causes (helpers/phase-transition-sync.js), and its own finish holds the
// finish event. A participant who joins, or a response that arrives, while
// the activity is being read is applied again on top of what the read
// returns, so it is never lost to a read that started before it.
import { currentPhaseIdOf } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { isMissingCaseInputsError } from '@ethicapp/teacher-helpers/design-case-inputs.js';
import { isSessionEvent, nextPhaseClock } from '@ethicapp/teacher-helpers/phase-clock-state.js';
import { reachedDeadline } from '@ethicapp/teacher-helpers/phase-deadline-notice.js';
import {
  TRANSITION_ACTIONS,
  TRANSITION_REASONS,
  isRestart,
  phaseTransitionAction,
  phaseTransitionNotice
} from '@ethicapp/teacher-helpers/phase-transition-sync.js';
import { mergeSubmittedResponse, submittedResponse } from '@ethicapp/teacher-helpers/submitted-responses.js';
import { API_ERROR_KINDS, isApiError } from '../../api/apiError.js';
import { TEACHER_ROOMS, TEACHER_SOCKET_EVENTS } from '../../realtime/teacherSocketEvents.js';

export const LOAD_STATUS = Object.freeze({
  IDLE: 'idle',
  LOADING: 'loading',
  READY: 'ready',
  FAILED: 'failed'
});

/** What `onNotice` listeners get, as `notice.type`. */
export const ACTIVITY_NOTICES = Object.freeze({
  // `{ sessionId, phaseId, phaseNumber, reason, own }`: the activity is at a
  // phase the page should move to. `reason` is the transition's ("teacher",
  // "deadline", "restart"), or null when a reconnect found the change; `own`
  // is true for this dashboard's own start.
  PHASE_TRANSITION: 'phaseTransition',
  // `{ sessionId, phaseId, phaseNumber, items, instructionsCorrected }`, once
  // the corrected activity is read (epic #1414).
  ITEMS_CORRECTED: 'itemsCorrected',
  // `{ sessionId }`: the activity was read again after a reconnect or a finish.
  RESYNCED: 'resynced',
  // `{ phaseId, endsAt }`: the last phase of a hard-mode activity reached its
  // deadline (#1116).
  DEADLINE_REACHED: 'deadlineReached',
  // The `onExternalServiceInstantiated` payload (#865) of this activity.
  SERVICE_INSTANTIATED: 'externalServiceInstantiated'
});

/** The `outcome` of startNextPhase. */
export const NEXT_PHASE_OUTCOMES = Object.freeze({
  // The phase started: `phaseId`, `phaseNumber`.
  STARTED: 'started',
  // Refused with 409 (PHASE_CHANGED, NO_NEXT_PHASE, ACTIVITY_FINISHED): the
  // activity was read again; `phaseId` is the phase it is at, or null.
  MOVED: 'moved',
  // 422 MISSING_CASE_INPUTS (#1220): `refusal` is the server's body.
  MISSING_CASE_INPUTS: 'missingCaseInputs',
  // Any other failure: `error`.
  FAILED: 'failed'
});

// The chat counts of a phase are read at most once per this interval while
// its messages arrive, and once more after the last one (ActivityStateService
// CHAT_NOTIFY_THROTTLE_MS).
export const CHAT_REFRESH_THROTTLE_MS = 3000;
// The current phase's chat counts are read again after this long without a
// message (ActivityStateService CHAT_REFRESH_WATCHDOG_MS).
export const CHAT_REFRESH_WATCHDOG_MS = 10000;

const SESSION_EVENTS = Object.freeze([
  TEACHER_SOCKET_EVENTS.STUDENT_JOINED,
  TEACHER_SOCKET_EVENTS.RESPONSE_SUBMITTED,
  TEACHER_SOCKET_EVENTS.CHAT_MESSAGE,
  TEACHER_SOCKET_EVENTS.EXTERNAL_SERVICE_INSTANTIATED,
  TEACHER_SOCKET_EVENTS.PHASE_TRANSITION,
  TEACHER_SOCKET_EVENTS.PHASE_CLOCK,
  TEACHER_SOCKET_EVENTS.ITEMS_CORRECTED,
  TEACHER_SOCKET_EVENTS.PHASE_DEADLINE_REACHED,
  TEACHER_SOCKET_EVENTS.ACTIVITY_FINISHED
]);

const DEFAULT_TIMERS = Object.freeze({
  setTimeout: (...args) => globalThis.setTimeout(...args),
  clearTimeout: (...args) => globalThis.clearTimeout(...args),
  setInterval: (...args) => globalThis.setInterval(...args),
  clearInterval: (...args) => globalThis.clearInterval(...args)
});

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function sameId(left, right) {
  return positiveId(left) !== null && positiveId(left) === positiveId(right);
}

/** The descriptor's entry of a phase, which carries its mode and items. */
export function descriptorPhase(descriptor, phaseId) {
  return (Array.isArray(descriptor?.phases) ? descriptor.phases : [])
    .find((phase) => sameId(phase?.id, phaseId)) ?? null;
}

function isTeamPhase(descriptor, phaseId) {
  return descriptorPhase(descriptor, phaseId)?.mode === 'team';
}

// The users with a joined participant, as ActivityStateService adds one: a
// participant already listed stays as listed.
function withJoinedUser(users, joined) {
  const list = Array.isArray(users) ? users : [];

  if (positiveId(joined?.id) === null || list.some((user) => sameId(user?.id, joined.id))) {
    return list;
  }
  return [...list, {
    id: joined.id,
    name: joined.name,
    role: joined.role || 'A',
    mail: joined.mail,
    device: joined.device
  }];
}

// The responses with a submitted one merged (helpers/submitted-responses.js),
// without touching the responses the previous state holds: the phase's entry
// and its responses are copied first. The same array when it is not kept.
function withSubmittedResponse(responses, phases, notice) {
  const phase = (Array.isArray(phases) ? phases : []).find((candidate) => sameId(candidate?.id, notice?.phaseId));

  if (!phase || !submittedResponse(notice)) {
    return responses;
  }

  const copy = (Array.isArray(responses) ? responses : []).map((entry) => (
    sameId(entry?.phaseId, notice.phaseId)
      ? { ...entry, responses: (Array.isArray(entry.responses) ? entry.responses : []).map((item) => ({ ...item })) }
      : entry
  ));
  return mergeSubmittedResponse(copy, notice, { phaseNumber: phase.number }) ? copy : responses;
}

/**
 * @param {object} options
 * @param {number|string} options.sessionId - The activity's session.
 * @param {ReturnType<import('./activityApi.js').createActivityApi>} options.api
 * @param {ReturnType<import('../../realtime/teacherRealtime.js').createTeacherRealtime>} options.realtime
 * @param {() => number} [options.now] - Local time in ms, for the clock offset
 *     and the chat refresh timing.
 * @param {typeof DEFAULT_TIMERS} [options.timers]
 * @param {Pick<Console, 'warn' | 'error'>} [options.logger]
 */
export function createActivityStore({
  sessionId: rawSessionId,
  api,
  realtime,
  now = () => Date.now(),
  timers = DEFAULT_TIMERS,
  logger = console
}) {
  const sessionId = Number(rawSessionId);
  const stateListeners = new Set();
  const noticeListeners = new Set();

  let state = Object.freeze({
    sessionId,
    status: LOAD_STATUS.IDLE,
    error: null,
    users: [],
    descriptor: null,
    phases: [],
    responses: [],
    phaseExtras: Object.freeze({}),
    clock: null,
    pseudonyms: null,
    deadlineReached: null,
    pending: Object.freeze({ nextPhase: false, finish: false })
  });

  // The reads after a transition, a correction, a finish or a reconnect, one
  // at a time (ActivityStateService enqueuePhaseSync).
  let syncQueue = Promise.resolve();
  // This dashboard's phase starts and finishes still running, and the events
  // they hold (ActivityStateService phaseSync).
  let ownStarts = 0;
  let deferredTransition = null;
  let ownFinishes = 0;
  let deferredFinish = false;
  // Joins and responses that arrived while reads are running, applied again
  // on top of what the reads return.
  let readsInFlight = 0;
  let liveJoins = [];
  let liveResponses = [];
  // A team phase's groups and counts, read one at a time per phase.
  const extrasReads = new Map();
  // The chat refresh of each phase: `{ lastAt, trailing }`.
  const chatRefreshes = new Map();
  let pseudonymFollowers = 0;
  let pseudonymRequest = 0;
  let stopFollowing = null;

  function commit(patch) {
    state = Object.freeze({ ...state, ...patch });
    Array.from(stateListeners).forEach((listener) => listener());
  }

  function setPending(patch) {
    commit({ pending: Object.freeze({ ...state.pending, ...patch }) });
  }

  function emitNotice(type, payload) {
    const notice = Object.freeze({ type, ...payload });
    Array.from(noticeListeners).forEach((listener) => {
      try {
        listener(notice);
      } catch (error) {
        logger.error(`[activity ${sessionId}] A notice listener failed.`, error);
      }
    });
  }

  // An expired session is the expiry flow's (src/api/sessionExpiry.js).
  function reportFailure(what, error) {
    if (isApiError(error) && error.kind === API_ERROR_KINDS.EXPIRED) {
      return;
    }
    logger.error(`[activity ${sessionId}] Could not ${what}.`, error);
  }

  function enqueueSync(task) {
    syncQueue = syncQueue.then(task).catch((error) => reportFailure('follow the activity', error));
    return syncQueue;
  }

  async function trackReads(read) {
    readsInFlight += 1;
    try {
      return await read();
    } finally {
      readsInFlight -= 1;
      if (readsInFlight === 0) {
        liveJoins = [];
        liveResponses = [];
      }
    }
  }

  // Whether a join or a response must be kept for the reads running, or for
  // the first read, which may not have started yet.
  function readsPending() {
    return readsInFlight > 0 || state.status === LOAD_STATUS.LOADING;
  }

  function withLiveJoins(users) {
    return liveJoins.reduce(withJoinedUser, users);
  }

  function withLiveResponses(responses, phases) {
    return liveResponses.reduce((merged, notice) => withSubmittedResponse(merged, phases, notice), responses);
  }

  // --- Reads -------------------------------------------------------------

  async function readPhaseExtras(phaseId) {
    const previous = state.phaseExtras[phaseId];
    const [groups, chatMessageCount] = await Promise.all([
      api.groups(phaseId).catch((error) => {
        reportFailure(`read the groups of phase ${phaseId}`, error);
        return previous?.groups ?? [];
      }),
      api.chatMessageCount(phaseId).catch((error) => {
        reportFailure(`read the chat counts of phase ${phaseId}`, error);
        return previous?.chatMessageCount ?? [];
      })
    ]);
    const extras = Object.freeze({ groups, chatMessageCount });
    commit({ phaseExtras: Object.freeze({ ...state.phaseExtras, [phaseId]: extras }) });
  }

  /**
   * Reads a team phase's groups and chat counts again; nothing for another
   * phase. A read asked for while one runs runs once after it.
   */
  function refreshPhase(rawPhaseId) {
    const phaseId = positiveId(rawPhaseId);

    if (phaseId === null || !isTeamPhase(state.descriptor, phaseId)) {
      return Promise.resolve();
    }

    const running = extrasReads.get(phaseId);
    if (running) {
      running.queued = true;
      return running.done;
    }

    const entry = { queued: false, done: null };
    entry.done = (async () => {
      try {
        do {
          entry.queued = false;
          await readPhaseExtras(phaseId);
        } while (entry.queued);
      } finally {
        extrasReads.delete(phaseId);
      }
    })();
    extrasReads.set(phaseId, entry);
    return entry.done;
  }

  // The team phases started and shown: every one of the descriptor's phases
  // that the started phases list.
  function startedTeamPhaseIds() {
    return state.phases
      .map((phase) => positiveId(phase?.id))
      .filter((phaseId) => phaseId !== null && isTeamPhase(state.descriptor, phaseId));
  }

  /**
   * Reads the extras of the team phases without them, and of `refresh`
   * ("all", or a list of phase ids) again.
   */
  function readTeamExtras(refresh = []) {
    const ids = startedTeamPhaseIds().filter((phaseId) => (
      refresh === 'all' || !(phaseId in state.phaseExtras) || refresh.some((id) => sameId(id, phaseId))
    ));
    return Promise.all(ids.map(refreshPhase));
  }

  async function refreshClock() {
    try {
      acceptPhaseClock(await api.clock(sessionId));
    } catch (error) {
      reportFailure('read the phase clock', error);
    }
    return state.clock;
  }

  // The phases, the descriptor and the responses, in ActivityStateService
  // reloadPhaseState's order, then the team phases' extras.
  async function reloadPhaseState({ refreshExtras = [] } = {}) {
    await trackReads(async () => {
      const phases = await api.startedPhases(sessionId);
      const descriptor = await api.descriptor(sessionId);
      const responses = await api.responses(sessionId);
      commit({ phases, descriptor, responses: withLiveResponses(responses, phases) });
    });
    await readTeamExtras(refreshExtras);
  }

  async function reloadUsers() {
    await trackReads(async () => {
      const users = await api.sessionUsers(sessionId);
      commit({ users: withLiveJoins(users) });
    });
  }

  // The first read, in ActivityStateService loadActivityState's order: the
  // users, the descriptor, the phases, the responses and the clock; then the
  // team phases' extras, as DashboardController reads each phase's.
  function load() {
    commit({ status: LOAD_STATUS.LOADING, error: null });
    return enqueueSync(async () => {
      try {
        await trackReads(async () => {
          const users = await api.sessionUsers(sessionId);
          const descriptor = await api.descriptor(sessionId);
          const phases = await api.startedPhases(sessionId);
          const responses = await api.responses(sessionId);
          commit({
            users: withLiveJoins(users),
            descriptor,
            phases,
            responses: withLiveResponses(responses, phases)
          });
        });
      } catch (error) {
        reportFailure('load the activity', error);
        commit({ status: LOAD_STATUS.FAILED, error });
        return;
      }

      await refreshClock();
      await readTeamExtras();
      commit({ status: LOAD_STATUS.READY });
    });
  }

  // --- Events ------------------------------------------------------------

  function handleStudentJoined(joined) {
    if (readsPending()) {
      liveJoins.push(joined);
    }
    if (!state.descriptor) {
      return;
    }

    const users = withJoinedUser(state.users, joined);
    if (users !== state.users) {
      commit({ users });
    }

    if (state.descriptor.status === 'finished') {
      return;
    }
    // A participant who joins while names are hidden gets a number.
    if (pseudonymFollowers > 0) {
      loadPseudonyms();
    }
    // A team phase may group them.
    refreshPhase(currentPhaseIdOf(state.descriptor));
  }

  function handleResponseSubmitted(notice) {
    if (!submittedResponse(notice)) {
      return;
    }
    if (readsPending()) {
      liveResponses.push(notice);
    }
    if (!state.descriptor) {
      return;
    }

    const responses = withSubmittedResponse(state.responses, state.phases, notice);
    if (responses === state.responses) {
      return;
    }
    commit({ responses });
    // As the AngularJS dashboard reads the phase again on each response.
    refreshPhase(notice.phaseId);
  }

  function isActivityPhase(phaseId) {
    return state.phases.some((phase) => sameId(phase?.id, phaseId));
  }

  function refreshChat(phaseId) {
    const entry = chatRefreshes.get(phaseId) ?? { lastAt: Number.NEGATIVE_INFINITY, trailing: null };
    entry.lastAt = now();
    chatRefreshes.set(phaseId, entry);
    refreshPhase(phaseId);
  }

  // At most one read per CHAT_REFRESH_THROTTLE_MS per phase while messages
  // arrive, and one after the last (ActivityStateService
  // handleChatMessageNotification).
  function handleChatMessage(message) {
    const phaseId = positiveId(message?.phaseId);

    if (phaseId === null || !state.descriptor || !isActivityPhase(phaseId)) {
      return;
    }

    const entry = chatRefreshes.get(phaseId) ?? { lastAt: Number.NEGATIVE_INFINITY, trailing: null };
    chatRefreshes.set(phaseId, entry);
    const elapsed = now() - entry.lastAt;

    if (elapsed >= CHAT_REFRESH_THROTTLE_MS) {
      if (entry.trailing !== null) {
        timers.clearTimeout(entry.trailing);
        entry.trailing = null;
      }
      refreshChat(phaseId);
      return;
    }

    if (entry.trailing === null) {
      entry.trailing = timers.setTimeout(() => {
        entry.trailing = null;
        refreshChat(phaseId);
      }, CHAT_REFRESH_THROTTLE_MS - elapsed);
    }
  }

  // The current phase's counts, after CHAT_REFRESH_WATCHDOG_MS without a
  // refresh, while its chat is open (ActivityStateService
  // startChatRefreshWatchdog).
  function chatWatchdog() {
    const descriptor = state.descriptor;
    const phaseId = positiveId(currentPhaseIdOf(descriptor));

    if (phaseId === null) {
      return;
    }

    // The started phases carry `chat`; the descriptor's phases do not.
    const started = state.phases.find((phase) => sameId(phase?.id, phaseId)) ?? descriptor.currentPhase;
    if (!started?.chat) {
      return;
    }

    const lastAt = chatRefreshes.get(phaseId)?.lastAt ?? Number.NEGATIVE_INFINITY;
    if (now() - lastAt >= CHAT_REFRESH_WATCHDOG_MS) {
      refreshChat(phaseId);
    }
  }

  function handleServiceInstantiated(payload) {
    if (isSessionEvent(payload, sessionId)) {
      emitNotice(ACTIVITY_NOTICES.SERVICE_INSTANTIATED, payload);
    }
  }

  /**
   * Follows `onPhaseTransition` (ActivityStateService handlePhaseTransition):
   * a phase this dashboard does not know yet, or a restart of the current
   * one, reads the activity again, then notifies PHASE_TRANSITION.
   */
  function handlePhaseTransition(event) {
    return enqueueSync(async () => {
      const action = phaseTransitionAction(event, {
        sessionId,
        descriptor: state.descriptor,
        ownStartPending: ownStarts > 0
      });

      if (action === TRANSITION_ACTIONS.DEFER) {
        deferredTransition = event;
        return;
      }
      if (action !== TRANSITION_ACTIONS.APPLY) {
        return;
      }

      // A restart gives the phase new chat rooms, so its counts start again.
      await reloadPhaseState({ refreshExtras: isRestart(event) ? [event.phaseId] : [] });
      const notice = phaseTransitionNotice(sessionId, state.descriptor, event.reason);
      if (notice) {
        emitNotice(ACTIVITY_NOTICES.PHASE_TRANSITION, { ...notice, own: false });
      }
    });
  }

  /**
   * Keeps `clock` as the phase clock unless it is another activity's or
   * older than the one kept (helpers/phase-clock-state.js). Returns whether
   * it was kept. The phase timer's "+1 min" (#1115) hands its answer here.
   */
  function acceptPhaseClock(clock) {
    const { accepted, clock: kept } = nextPhaseClock(state.clock, clock, { sessionId, localNowMs: now() });

    if (accepted) {
      commit({ clock: kept });
    }
    return accepted;
  }

  // Follows `onItemsCorrected` (ActivityStateService handleItemsCorrected).
  function handleItemsCorrected(event) {
    if (!isSessionEvent(event, sessionId)) {
      return Promise.resolve();
    }

    return enqueueSync(async () => {
      if (!state.descriptor) {
        return;
      }

      const phaseId = positiveId(event.phaseId);
      await reloadPhaseState({ refreshExtras: phaseId === null ? [] : [phaseId] });
      emitNotice(ACTIVITY_NOTICES.ITEMS_CORRECTED, {
        sessionId,
        phaseId,
        phaseNumber: positiveId(event.phaseNumber),
        items: Array.isArray(event.items) ? event.items : [],
        instructionsCorrected: event.instructionsCorrected === true
      });
    });
  }

  /**
   * Follows a correction or a restart this dashboard made (epic #1414,
   * ActivityStateService followCorrection), without waiting for its socket
   * event, which may come from another process or not at all; the event,
   * when it arrives, reads the same again. A correction reads the activity
   * again as `onItemsCorrected` does and notifies ITEMS_CORRECTED. A restart
   * of phase `restartedPhaseId` also reads the clock and that phase's chat
   * counts again, then notifies PHASE_TRANSITION with reason "restart" and
   * `own: true`; when the activity moved on meanwhile, the notice has reason
   * null, as after a reconnect.
   * @param {{ phaseId?: number|null, phaseNumber?: number|null,
   *     restartedPhaseId?: number|null }} correction
   * @returns {Promise<void>}
   */
  function followCorrection({ phaseId = null, phaseNumber = null, restartedPhaseId = null } = {}) {
    const restarted = positiveId(restartedPhaseId);

    if (restarted === null) {
      return handleItemsCorrected({ sessionId, phaseId, phaseNumber, items: [], instructionsCorrected: false });
    }

    return enqueueSync(async () => {
      if (!state.descriptor) {
        return;
      }
      await reloadPhaseState({ refreshExtras: [restarted] });
      await refreshClock();
      const stillCurrent = sameId(state.descriptor?.currentPhase?.id, restarted);
      const reason = stillCurrent ? TRANSITION_REASONS.RESTART : null;
      const notice = phaseTransitionNotice(sessionId, state.descriptor, reason);
      if (notice) {
        emitNotice(ACTIVITY_NOTICES.PHASE_TRANSITION, { ...notice, own: true });
      }
    });
  }

  function handleDeadlineReached(event) {
    const reached = reachedDeadline(event, state.clock, sessionId);

    if (reached) {
      commit({ deadlineReached: Object.freeze(reached) });
      emitNotice(ACTIVITY_NOTICES.DEADLINE_REACHED, reached);
    }
  }

  // Reads the finished activity again (ActivityStateService
  // followActivityFinished).
  function followActivityFinished({ unlessKnown = false } = {}) {
    return enqueueSync(async () => {
      if (!state.descriptor || (unlessKnown && state.descriptor.status === 'finished')) {
        return;
      }
      await reloadPhaseState({ refreshExtras: 'all' });
      await refreshClock();
      emitNotice(ACTIVITY_NOTICES.RESYNCED, { sessionId });
    });
  }

  // Follows `onActivityFinished` (ActivityStateService handleActivityFinished).
  function handleActivityFinished(event) {
    if (!isSessionEvent(event, sessionId)) {
      return Promise.resolve();
    }
    if (ownFinishes > 0) {
      deferredFinish = true;
      return Promise.resolve();
    }
    return followActivityFinished({ unlessKnown: true });
  }

  /**
   * Reads the activity again after the socket reconnected
   * (ActivityStateService resyncAfterReconnect), since events may have been
   * missed: the users, the phases, the descriptor, the responses, every team
   * phase's extras and the clock. Notifies PHASE_TRANSITION (reason null)
   * when the activity moved meanwhile, then RESYNCED. An activity whose
   * first read failed is loaded again.
   */
  function resync() {
    if (state.status === LOAD_STATUS.FAILED) {
      return load();
    }

    return enqueueSync(async () => {
      if (!state.descriptor) {
        return;
      }

      const phaseBefore = positiveId(state.descriptor.currentPhase?.id);
      await reloadUsers();
      await reloadPhaseState({ refreshExtras: 'all' });
      await refreshClock();

      const notice = phaseTransitionNotice(sessionId, state.descriptor, null);
      if (notice && notice.phaseId !== phaseBefore) {
        emitNotice(ACTIVITY_NOTICES.PHASE_TRANSITION, { ...notice, own: false });
      }
      emitNotice(ACTIVITY_NOTICES.RESYNCED, { sessionId });
    });
  }

  const eventHandlers = {
    [TEACHER_SOCKET_EVENTS.STUDENT_JOINED]: handleStudentJoined,
    [TEACHER_SOCKET_EVENTS.RESPONSE_SUBMITTED]: handleResponseSubmitted,
    [TEACHER_SOCKET_EVENTS.CHAT_MESSAGE]: handleChatMessage,
    [TEACHER_SOCKET_EVENTS.EXTERNAL_SERVICE_INSTANTIATED]: handleServiceInstantiated,
    [TEACHER_SOCKET_EVENTS.PHASE_TRANSITION]: handlePhaseTransition,
    [TEACHER_SOCKET_EVENTS.PHASE_CLOCK]: acceptPhaseClock,
    [TEACHER_SOCKET_EVENTS.ITEMS_CORRECTED]: handleItemsCorrected,
    [TEACHER_SOCKET_EVENTS.PHASE_DEADLINE_REACHED]: handleDeadlineReached,
    [TEACHER_SOCKET_EVENTS.ACTIVITY_FINISHED]: handleActivityFinished
  };

  // --- Actions -----------------------------------------------------------

  async function reloadAfterAction(what) {
    try {
      await reloadPhaseState();
    } catch (error) {
      reportFailure(`read the activity again after ${what}`, error);
    }
  }

  /**
   * Starts the next phase (#906) with one call, as ActivityStateService and
   * DashboardController do: the activity is read again afterwards, and also
   * after a 409 (PHASE_CHANGED: another dashboard or the deadline moved it
   * first), so the page shows where it is. Both notify PHASE_TRANSITION with
   * `own: true` for the phase to move to. Never throws.
   * @returns {Promise<{ outcome: string, phaseId?: number|null, phaseNumber?: number|null,
   *     code?: string|null, refusal?: object|null, error?: unknown }>}
   */
  async function startNextPhase() {
    if (!state.descriptor) {
      return { outcome: NEXT_PHASE_OUTCOMES.FAILED, error: new Error('The activity is not loaded.') };
    }

    const expectedPhaseNumber = state.descriptor.currentPhase?.number ?? 0;
    ownStarts += 1;
    setPending({ nextPhase: true });

    try {
      let phase;

      try {
        phase = await api.startNextPhase(sessionId, expectedPhaseNumber);
      } catch (error) {
        if (error?.status === 409) {
          await reloadAfterAction('a refused phase start');
          const phaseId = positiveId(state.descriptor?.currentPhase?.id);
          if (phaseId !== null) {
            emitNotice(ACTIVITY_NOTICES.PHASE_TRANSITION, {
              sessionId,
              phaseId,
              phaseNumber: positiveId(state.descriptor.currentPhase.number),
              reason: null,
              own: true
            });
          }
          return { outcome: NEXT_PHASE_OUTCOMES.MOVED, phaseId, code: error.code ?? null, error };
        }
        if (isMissingCaseInputsError({ status: error?.status, data: error?.body })) {
          return { outcome: NEXT_PHASE_OUTCOMES.MISSING_CASE_INPUTS, refusal: error.body, error };
        }
        reportFailure('start the next phase', error);
        return { outcome: NEXT_PHASE_OUTCOMES.FAILED, error };
      }

      await reloadAfterAction('a phase start');
      const current = state.descriptor?.currentPhase;
      const phaseId = positiveId(phase?.id) ?? positiveId(current?.id);
      const phaseNumber = positiveId(phase?.number) ?? positiveId(current?.number);

      if (phaseId !== null) {
        emitNotice(ACTIVITY_NOTICES.PHASE_TRANSITION, {
          sessionId, phaseId, phaseNumber, reason: 'teacher', own: true
        });
      }
      return { outcome: NEXT_PHASE_OUTCOMES.STARTED, phaseId, phaseNumber };
    } finally {
      ownStarts -= 1;
      if (ownStarts === 0) {
        setPending({ nextPhase: false });
        if (deferredTransition) {
          const deferred = deferredTransition;
          deferredTransition = null;
          handlePhaseTransition(deferred);
        }
      }
    }
  }

  /**
   * Finishes the activity, then reads it again (ActivityStateService
   * finishActivity). Its own `onActivityFinished` is held meanwhile; when
   * the request fails, a finish notice from another dashboard that arrived
   * meanwhile is followed then. Never throws.
   * @returns {Promise<{ ok: boolean, data?: unknown, error?: unknown }>}
   */
  async function finishActivity() {
    ownFinishes += 1;
    setPending({ finish: true });
    let finished = false;

    try {
      const data = await api.finish(sessionId);
      finished = true;
      await followActivityFinished();
      return { ok: true, data: data ?? null };
    } catch (error) {
      reportFailure('finish the activity', error);
      return { ok: false, error };
    } finally {
      ownFinishes -= 1;
      if (ownFinishes === 0) {
        setPending({ finish: false });
        if (deferredFinish) {
          deferredFinish = false;
          if (!finished) {
            followActivityFinished({ unlessKnown: true });
          }
        }
      }
    }
  }

  /**
   * Reads the students' pseudonym numbers (#897); only the latest read
   * counts, and a failed one keeps the numbers known.
   */
  async function loadPseudonyms() {
    const request = ++pseudonymRequest;

    try {
      const pseudonyms = await api.pseudonyms(sessionId);
      if (request === pseudonymRequest) {
        commit({ pseudonyms });
      }
    } catch (error) {
      reportFailure('read the pseudonyms', error);
    }
  }

  /**
   * While names are hidden: reads the numbers now, when no one else follows
   * them, and again after each participant joins. Returns the function that
   * stops following them.
   */
  function followPseudonyms() {
    pseudonymFollowers += 1;
    if (pseudonymFollowers === 1) {
      loadPseudonyms();
    }

    let released = false;
    return () => {
      if (!released) {
        released = true;
        pseudonymFollowers -= 1;
      }
    };
  }

  // --- Lifecycle ---------------------------------------------------------

  /**
   * Follows the session room's events and reconnections, holds the room and
   * loads the activity unless it is loaded or loading. Returns the function
   * that stops following; the data stays, and a later start() follows again.
   */
  function start() {
    if (stopFollowing) {
      return stopFollowing;
    }

    const releases = [
      ...SESSION_EVENTS.map((eventName) => realtime.subscribe(eventName, eventHandlers[eventName])),
      realtime.onReconnect(resync),
      realtime.joinRoom(TEACHER_ROOMS.SESSION, sessionId)
    ];
    const watchdog = timers.setInterval(chatWatchdog, CHAT_REFRESH_WATCHDOG_MS);

    if (state.status === LOAD_STATUS.IDLE || state.status === LOAD_STATUS.FAILED) {
      load();
    }

    let stopped = false;
    stopFollowing = () => {
      if (stopped) {
        return;
      }
      stopped = true;
      stopFollowing = null;
      releases.forEach((release) => release());
      timers.clearInterval(watchdog);
      chatRefreshes.forEach((entry) => {
        if (entry.trailing !== null) {
          timers.clearTimeout(entry.trailing);
          entry.trailing = null;
        }
      });
    };
    return stopFollowing;
  }

  return {
    sessionId,
    getState: () => state,
    /** For useSyncExternalStore. */
    subscribe(listener) {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    /** Calls `listener(notice)` with each ACTIVITY_NOTICES notice. */
    onNotice(listener) {
      noticeListeners.add(listener);
      return () => {
        noticeListeners.delete(listener);
      };
    },
    start,
    /** Loads the activity again from scratch, as after a failed first read. */
    reload: load,
    resync,
    startNextPhase,
    finishActivity,
    refreshPhase,
    refreshClock,
    acceptPhaseClock,
    followCorrection,
    loadPseudonyms,
    followPseudonyms
  };
}
