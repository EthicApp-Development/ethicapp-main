// What the dashboard's components read from an activity store's state
// (activityStore.js), through the shared helpers of
// ethicapp/frontend/assets/js/helpers/ (#1526, epic #1502).
//
// A started phase's data has the shape the helpers take, as in the
// AngularJS DashboardController:
//
//     { descriptor, items, state, chatMessageCount }
//
// `descriptor` is the descriptor's entry of the phase, `items` its
// phaseItems() (helpers/dashboard-item-views.js), `state` its table rows
// (helpers/dashboard-data-joiners.js buildPhaseState) and `chatMessageCount`
// a team phase's counts, or null. The helpers of activity-dashboard.js,
// hidden-names.js and response-detail.js take this shape.
//
// Selectors that build objects return the same object while their inputs
// stay the same, so components can pass them to memoized children and
// useSyncExternalStore. `translate` is the page's `t` (useTranslation); the
// rows use it for the groups' names.
import { currentPhaseIdOf } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { activityStatus, connectedStudentCount } from '@ethicapp/teacher-helpers/activity-bar.js';
import { buildPhaseState, chatMessageTotals } from '@ethicapp/teacher-helpers/dashboard-data-joiners.js';
import { phaseItems } from '@ethicapp/teacher-helpers/dashboard-item-views.js';
import { pseudonymNumberMap } from '@ethicapp/teacher-helpers/hidden-names.js';
import { lastPhaseDeadlineNotice } from '@ethicapp/teacher-helpers/phase-deadline-notice.js';
import { descriptorPhase } from './activityStore.js';

const EMPTY_MAP = new Map();

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** The activity descriptor, or null before it loads. */
export function selectDescriptor(state) {
  return state.descriptor;
}

/** The design the activity runs: the descriptor's snapshot (#1368), or null. */
export function selectDesign(state) {
  const design = state.descriptor?.design;
  return design && typeof design === 'object' ? design : null;
}

/** "initiated", "in_progress", "finished", or null (helpers/activity-bar.js). */
export function selectActivityStatus(state) {
  return activityStatus(state.descriptor?.status);
}

export function selectIsFinished(state) {
  return state.descriptor?.status === 'finished';
}

/** The phase in progress, or null: none before the first and once finished. */
export function selectCurrentPhaseId(state) {
  return positiveId(currentPhaseIdOf(state.descriptor));
}

/**
 * Whether the current phase is the design's last (DashboardController
 * lastPhaseReached): no next phase to start.
 */
export function selectLastPhaseReached(state) {
  const number = Number(state.descriptor?.currentPhase?.number);
  const total = selectDesign(state)?.phases?.length;
  return Number.isInteger(number) && number > 0 && Number.isInteger(total) && number >= total;
}

/** The session's users, the teacher included. */
export function selectParticipants(state) {
  return state.users;
}

/** How many students joined (helpers/activity-bar.js). */
export function selectStudentCount(state) {
  return connectedStudentCount(state.users);
}

const pseudonymMaps = new WeakMap();

/**
 * The students' pseudonym numbers (#897) as a Map from student id to
 * number, empty until followPseudonyms() or loadPseudonyms() reads them.
 */
export function selectPseudonymNumbers(state) {
  const { pseudonyms } = state;

  if (!Array.isArray(pseudonyms)) {
    return EMPTY_MAP;
  }
  if (!pseudonymMaps.has(pseudonyms)) {
    pseudonymMaps.set(pseudonyms, pseudonymNumberMap(pseudonyms));
  }
  return pseudonymMaps.get(pseudonyms);
}

/**
 * The phase clock (helpers/phase-clock-state.js): the server's fields plus
 * `offsetMs` and `receivedAt`, or null before it is read.
 */
export function selectPhaseClock(state) {
  return state.clock;
}

/**
 * The notice for the last phase's deadline in a hard-mode activity
 * (helpers/phase-deadline-notice.js), or null; never once finished.
 * @param {object} state
 * @param {{ localNowMs: number, dismissedKey?: string|null }} options
 */
export function selectLastPhaseDeadlineNotice(state, { localNowMs, dismissedKey = null }) {
  if (selectIsFinished(state)) {
    return null;
  }
  return lastPhaseDeadlineNotice(state.clock, { localNowMs, reached: state.deadlineReached, dismissedKey });
}

/**
 * A team phase's groups (GET /phases/:id/groups): `[{ id, number,
 * participants, members: [{ id, anon_mask }] }]`, `anon_mask` being a
 * member's letter. Null for another phase, or before they are read. The
 * rows carry each participant's `groupId`, `groupNumber` and `groupLetter`.
 */
export function selectPhaseGroups(state, phaseId) {
  return state.phaseExtras[positiveId(phaseId)]?.groups ?? null;
}

/**
 * The messages of a group's room in a phase, every author's (the members,
 * the teacher and AI agents), as its summary row counts them.
 */
export function selectGroupMessageCount(state, phaseId, groupId) {
  const counts = state.phaseExtras[positiveId(phaseId)]?.chatMessageCount;
  const chatRooms = descriptorPhase(state.descriptor, phaseId)?.chatRooms;
  return chatMessageTotals(counts, chatRooms).byGroup.get(positiveId(groupId)) ?? 0;
}

// Each phase's data, by its descriptor entry, with what it was built from.
const phaseDataCache = new WeakMap();

function responsesEntry(state, phaseId) {
  return (Array.isArray(state.responses) ? state.responses : [])
    .find((entry) => positiveId(entry?.phaseId) === phaseId) ?? null;
}

/**
 * A started phase's data, or null when the phase did not start, or is a
 * team phase whose groups are not read yet: the AngularJS dashboard also
 * shows a phase only once its groups arrive.
 * @param {object} state
 * @param {number|string} phaseId
 * @param {(key: string, params?: object) => string} translate
 */
export function selectPhaseData(state, phaseId, translate) {
  const id = positiveId(phaseId);
  const descriptor = descriptorPhase(state.descriptor, id);

  if (!descriptor || !state.phases.some((phase) => positiveId(phase?.id) === id)) {
    return null;
  }

  const team = descriptor.mode === 'team';
  const extras = team ? state.phaseExtras[id] ?? null : null;
  if (team && !extras) {
    return null;
  }

  const responses = responsesEntry(state, id);
  const cached = phaseDataCache.get(descriptor);
  if (cached && cached.responses === responses && cached.users === state.users &&
    cached.extras === extras && cached.translate === translate) {
    return cached.value;
  }

  const items = phaseItems(descriptor);
  const chatMessageCount = extras?.chatMessageCount ?? null;
  const rows = buildPhaseState({
    descriptor,
    items,
    responses: Array.isArray(responses?.responses) ? responses.responses : [],
    users: state.users,
    groups: extras?.groups ?? null,
    chatMessageCount,
    translate
  });
  const value = Object.freeze({ descriptor, items, state: rows, chatMessageCount });
  phaseDataCache.set(descriptor, { responses, users: state.users, extras, translate, value });
  return value;
}

/** A started phase's table rows, participants' and groups' summary rows. */
export function selectPhaseRows(state, phaseId, translate) {
  return selectPhaseData(state, phaseId, translate)?.state ?? [];
}

// The last list of started phases, by the started phases it came from.
const startedPhasesCache = new WeakMap();

/**
 * Every started phase's data that selectPhaseData gives, in the order the
 * phases started (the AngularJS dashboard's `dashboardPhaseData`). The same
 * array while every phase's data stays the same.
 */
export function selectStartedPhases(state, translate) {
  const list = state.phases
    .map((phase) => selectPhaseData(state, phase?.id, translate))
    .filter(Boolean);
  const cached = startedPhasesCache.get(state.phases);

  if (cached && cached.length === list.length && cached.every((phaseData, index) => phaseData === list[index])) {
    return cached;
  }
  startedPhasesCache.set(state.phases, list);
  return list;
}
