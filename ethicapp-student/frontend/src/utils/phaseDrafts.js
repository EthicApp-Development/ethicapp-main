import * as semanticDifferentialAnswers from '@ethicapp/shared/participant-items/semanticDifferentialAnswer.js';
import { itemInstanceIdOf, phaseItems, savedResponsesByItemInstanceId } from '@ethicapp/shared/participant-items/phaseItems.js';

/**
 * The answers a participant has typed but not submitted, kept on the device
 * (epic #1105, #1118) so that a reload does not lose them and a hard
 * deadline can send them.
 *
 * One `localStorage` entry per user, session and phase, under
 * `ethicapp.student.phaseDrafts.v1:<userId>:<sessionId>:<phaseId>`:
 *
 *     { updatedAt, tasks: { [itemInstanceId]: { value?, justification? } } }
 *
 * `tasks` holds the drafts by item instance id (#1377; the task id of the
 * state before was the same id). A draft keeps only what the participant
 * changed: `value` and `justification` are each optional, and the stored
 * response fills in the rest (semanticDifferentialAnswer.js,
 * `effectiveAnswer`).
 *
 * Only items of a type listed in DRAFT_ANSWERS_BY_ITEM_TYPE keep drafts;
 * the others, and items of a type the app does not render, are left out.
 *
 * Growth is bounded: an entry not written for `ttlMs` is dropped, and
 * `prune` keeps the `maxEntries` newest. A draft equal to the stored answer
 * is not kept, so a submitted answer leaves no entry behind.
 *
 * Storage can be missing or refuse access (private windows, blocked site
 * data, quota): every access is wrapped, and the store then keeps nothing
 * while the page still holds the drafts in memory.
 */

/**
 * The answer rules of each item type that keeps drafts: how a stored
 * response reads as an answer, how a draft completes it, when two answers
 * are the same, why the server would refuse one, and the response body that
 * sends it. Only the semantic differential runs today (epic #1364).
 */
export const DRAFT_ANSWERS_BY_ITEM_TYPE = Object.freeze({
  [semanticDifferentialAnswers.SEMANTIC_DIFFERENTIAL_ITEM_TYPE]: semanticDifferentialAnswers
});

/** The answer rules of an item's type, or null when the type keeps no drafts. */
export function draftAnswersOf(item) {
  const type = item?.itemType;
  return typeof type === 'string' && Object.hasOwn(DRAFT_ANSWERS_BY_ITEM_TYPE, type)
    ? DRAFT_ANSWERS_BY_ITEM_TYPE[type]
    : null;
}

// What became of a draft when its phase ran out of time
// (pages/session-detail/deadlineDraftSender.js).
export const DRAFT_OUTCOMES = Object.freeze({
  SENDING: 'sending',
  SENT: 'sent',
  KEPT: 'kept'
});

export const PHASE_DRAFTS_KEY_PREFIX = 'ethicapp.student.phaseDrafts.v1';
// What became of the drafts of a phase whose time ran out, kept so the
// phase's tab and the page notice say it after a reload (#1118):
//
//     { updatedAt, tasks: { [itemInstanceId]: { status, reason } }, final, dismissed }
//
// `status` is "sent" or "kept"; `final` says the phase's time ran out (the
// 00:00 or transition trigger is done); `dismissed` that the student closed
// the page notice.
export const DRAFT_OUTCOMES_KEY_PREFIX = 'ethicapp.student.phaseDraftOutcomes.v1';

export const PHASE_DRAFTS_DEFAULTS = Object.freeze({
  ttlMs: 24 * 60 * 60 * 1000,
  maxEntries: 30
});

function positiveInteger(value) {
  const number = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isInteger(number) && number > 0
    ? number
    : null;
}

function phaseEntryKey(prefix, { userId, sessionId, phaseId } = {}) {
  const ids = [userId, sessionId, phaseId].map(positiveInteger);
  return ids.includes(null) ? null : `${prefix}:${ids.join(':')}`;
}

/**
 * @param {{ userId: unknown, sessionId: unknown, phaseId: unknown }} scope
 * @returns {string|null} null when any id is not a positive integer.
 */
export function phaseDraftKey(scope) {
  return phaseEntryKey(PHASE_DRAFTS_KEY_PREFIX, scope);
}

export function draftOutcomeKey(scope) {
  return phaseEntryKey(DRAFT_OUTCOMES_KEY_PREFIX, scope);
}

/** Only well-formed task drafts: positive integer ids, an integer value, a string justification. */
export function sanitizeTaskDrafts(tasks) {
  if (!tasks || typeof tasks !== 'object') {
    return {};
  }

  return Object.entries(tasks).reduce((acc, [itemInstanceId, draft]) => {
    const id = positiveInteger(itemInstanceId);
    if (id === null || !draft || typeof draft !== 'object') {
      return acc;
    }

    const clean = {};
    if (Number.isInteger(draft.value)) clean.value = draft.value;
    if (typeof draft.justification === 'string') clean.justification = draft.justification;
    if (Object.keys(clean).length > 0) acc[id] = clean;
    return acc;
  }, {});
}

/** Only settled outcomes ("sent" or "kept") of positive integer item instance ids. */
export function sanitizeOutcomes(tasks) {
  if (!tasks || typeof tasks !== 'object') {
    return {};
  }

  return Object.entries(tasks).reduce((acc, [itemInstanceId, outcome]) => {
    const id = positiveInteger(itemInstanceId);
    const status = outcome?.status;
    if (id === null || (status !== DRAFT_OUTCOMES.SENT && status !== DRAFT_OUTCOMES.KEPT)) {
      return acc;
    }
    acc[id] = { status, reason: typeof outcome.reason === 'string' ? outcome.reason : null };
    return acc;
  }, {});
}

function defaultStorage() {
  return globalThis.localStorage;
}

// One entry per user, session and phase under `prefix`, with the time to
// live, the entry limit and the wrapped storage access both stores share.
// `sanitize` turns what was read into the entry's data, or null when there
// is nothing worth keeping.
function createScopedStore({ prefix, sanitize, getStorage, now, ttlMs, maxEntries }) {
  function storage() {
    try {
      const instance = getStorage();
      return instance && typeof instance.getItem === 'function' ? instance : null;
    } catch {
      return null;
    }
  }

  function readEntry(instance, key) {
    try {
      const raw = instance.getItem(key);
      if (typeof raw !== 'string') return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Number.isFinite(parsed.updatedAt)) return null;
      return { updatedAt: parsed.updatedAt, data: sanitize(parsed) };
    } catch {
      return null;
    }
  }

  function removeKey(instance, key) {
    try {
      instance.removeItem(key);
    } catch {
      // Nothing else to do: the entry expires.
    }
  }

  function ownKeys(instance) {
    const keys = [];
    try {
      for (let index = 0; index < instance.length; index += 1) {
        const key = instance.key(index);
        if (typeof key === 'string' && key.startsWith(`${prefix}:`)) keys.push(key);
      }
    } catch {
      return [];
    }
    return keys;
  }

  function isLive(entry) {
    return Boolean(entry && entry.data && now() - entry.updatedAt <= ttlMs);
  }

  return {
    load(scope) {
      const key = phaseEntryKey(prefix, scope);
      const instance = storage();
      if (!key || !instance) return null;

      const entry = readEntry(instance, key);
      if (!isLive(entry)) {
        if (entry) removeKey(instance, key);
        return null;
      }
      return entry.data;
    },

    save(scope, value) {
      const key = phaseEntryKey(prefix, scope);
      const instance = storage();
      if (!key || !instance) return;

      const data = sanitize(value);
      if (!data) {
        removeKey(instance, key);
        return;
      }

      const current = readEntry(instance, key);
      if (isLive(current) && JSON.stringify(current.data) === JSON.stringify(data)) {
        return;
      }

      try {
        instance.setItem(key, JSON.stringify({ updatedAt: now(), ...data }));
      } catch {
        // Quota or access refused: the page still has it in memory.
      }
    },

    prune() {
      const instance = storage();
      if (!instance) return;

      const live = [];
      ownKeys(instance).forEach((key) => {
        const entry = readEntry(instance, key);
        if (isLive(entry)) {
          live.push({ key, updatedAt: entry.updatedAt });
        } else {
          removeKey(instance, key);
        }
      });

      live
        .sort((left, right) => right.updatedAt - left.updatedAt)
        .slice(Math.max(0, maxEntries))
        .forEach(({ key }) => removeKey(instance, key));
    },

    clearAll() {
      const instance = storage();
      if (!instance) return;
      ownKeys(instance).forEach((key) => removeKey(instance, key));
    }
  };
}

function storeOptions({
  getStorage = defaultStorage,
  now = () => Date.now(),
  ttlMs = PHASE_DRAFTS_DEFAULTS.ttlMs,
  maxEntries = PHASE_DRAFTS_DEFAULTS.maxEntries
} = {}) {
  return { getStorage, now, ttlMs, maxEntries };
}

/**
 * The drafts on the device.
 *
 * - `load(scope)`: the phase's drafts, by item instance id; empty when there
 *   are none or they expired;
 * - `save(scope, tasks)`: replaces them; none removes the entry. An
 *   unchanged entry is not written again, so its age counts from the last
 *   change;
 * - `prune()`: drops expired and unreadable entries, then all but the
 *   `maxEntries` newest;
 * - `clearAll()`: removes every draft on the device, for every user.
 *
 * @param {object} [options]
 * @param {() => Storage|undefined} [options.getStorage] - May throw.
 * @param {() => number} [options.now]
 * @param {number} [options.ttlMs]
 * @param {number} [options.maxEntries]
 */
export function createPhaseDraftStore(options) {
  const store = createScopedStore({
    prefix: PHASE_DRAFTS_KEY_PREFIX,
    sanitize: (value) => {
      const tasks = sanitizeTaskDrafts(value?.tasks);
      return Object.keys(tasks).length > 0 ? { tasks } : null;
    },
    ...storeOptions(options)
  });

  return {
    load: (scope) => store.load(scope)?.tasks ?? {},
    save: (scope, tasks) => store.save(scope, { tasks }),
    prune: () => store.prune(),
    clearAll: () => store.clearAll()
  };
}

/**
 * The outcomes of the drafts of each phase whose time ran out, with the
 * same scope, time to live and limits as the drafts.
 *
 * - `load(scope)`: `{ tasks, final, dismissed }` or null;
 * - `save(scope, { tasks, final, dismissed })`: no settled outcome removes
 *   the entry.
 */
export function createDraftOutcomeStore(options) {
  return createScopedStore({
    prefix: DRAFT_OUTCOMES_KEY_PREFIX,
    sanitize: (value) => {
      const tasks = sanitizeOutcomes(value?.tasks);
      return Object.keys(tasks).length > 0
        ? { tasks, final: value?.final === true, dismissed: value?.dismissed === true }
        : null;
    },
    ...storeOptions(options)
  });
}

/** Removes every draft and outcome kept on this device, for every user: the student logs out. */
export function clearPhaseDraftsOnDevice() {
  createPhaseDraftStore().clearAll();
  createDraftOutcomeStore().clearAll();
}

// The phase's items that keep drafts, with their answer rules.
function draftItems(phase) {
  return phaseItems(phase)
    .map((item) => ({ item, itemInstanceId: itemInstanceIdOf(item), answers: draftAnswersOf(item) }))
    .filter(({ answers }) => answers !== null);
}

/**
 * The drafts worth keeping: those of items that keep drafts whose answer
 * differs from the stored one. A draft equal to the stored answer, empty
 * with none stored, or of an item the phase does not list, is dropped. A
 * phase that lists no items yet keeps every draft as it is.
 *
 * @param {object} phase - A phase of full_state, with `tasks` and `responses`.
 * @param {object} drafts - Drafts by item instance id.
 * @returns {object} Drafts by item instance id.
 */
export function keepUnsavedDrafts(phase, drafts) {
  const clean = sanitizeTaskDrafts(drafts);
  if (phaseItems(phase).length === 0) return clean;
  const saved = savedResponsesByItemInstanceId(phase);

  return draftItems(phase).reduce((acc, { itemInstanceId, answers }) => {
    if (!Object.hasOwn(clean, itemInstanceId)) return acc;

    const draft = clean[itemInstanceId];
    const stored = answers.savedAnswer(saved[itemInstanceId]);
    const answer = answers.effectiveAnswer(draft, stored);
    const unchanged = stored ? answers.sameAnswer(answer, stored) : answers.isEmptyAnswer(answer);
    if (!unchanged) acc[itemInstanceId] = draft;
    return acc;
  }, {});
}

/**
 * The drafts of the item instances the phase lists, and no other: after a
 * restart (epic #1414) the phase's items are new instances, and the drafts
 * of the old ones no longer belong to any item. Unlike keepUnsavedDrafts, a
 * phase that lists no items keeps none.
 *
 * @param {object} phase - A phase of full_state, with `tasks`.
 * @param {object} drafts - Drafts by item instance id.
 * @returns {object} Drafts by item instance id.
 */
export function draftsOfPhaseItems(phase, drafts) {
  const clean = sanitizeTaskDrafts(drafts);
  const ids = new Set(phaseItems(phase).map(itemInstanceIdOf));
  return Object.fromEntries(Object.entries(clean).filter(([itemInstanceId]) => ids.has(Number(itemInstanceId))));
}

/**
 * The phase's answers that differ from what the server stored, in item
 * order, each with the answer, the response body that would be sent
 * (`{ itemInstanceId, body }` of POST /activities/:id/response) and why the
 * server would refuse it (null when it would accept it).
 *
 * @param {object} phase - A phase of full_state, with `tasks` and `responses`.
 * @param {object} drafts - Drafts by item instance id.
 * @returns {Array<{ itemInstanceId: number, answer: object, body: object|null, problem: string|null }>}
 *     `body` is null when the answer has a problem.
 */
export function unsentDrafts(phase, drafts) {
  const unsaved = keepUnsavedDrafts(phase, drafts);
  const saved = savedResponsesByItemInstanceId(phase);

  return draftItems(phase)
    .filter(({ itemInstanceId }) => Object.hasOwn(unsaved, itemInstanceId))
    .map(({ item, itemInstanceId, answers }) => {
      const answer = answers.normalizeAnswer(
        answers.effectiveAnswer(unsaved[itemInstanceId], answers.savedAnswer(saved[itemInstanceId]))
      );
      const problem = answers.answerProblem(item.definition, answer);
      return { itemInstanceId, answer, body: problem ? null : answers.responseBody(answer), problem };
    });
}

/**
 * The note under an item about its draft (#1118), or null:
 *
 * - "sending": an automatic send is on its way;
 * - "sent": it was sent for the student when time ran out;
 * - "kept": the phase is over and the draft was never stored (incomplete,
 *   refused, or the teacher closed the phase by hand);
 * - "open": time ran out and the draft could not be sent, but the phase
 *   still takes answers (the last phase of a hard-mode activity, which the
 *   teacher finishes by hand).
 *
 * `problem` is the draft's ANSWER_PROBLEMS reason, or null.
 *
 * @param {object} options
 * @param {{ status: string }|undefined} options.outcome - The task's automatic outcome.
 * @param {{ problem: string|null }|undefined} options.unsent - The task's unsent draft (`unsentDrafts`).
 * @param {boolean} options.phaseOver - The phase no longer takes answers.
 * @returns {{ kind: string, problem: string|null }|null}
 */
export function draftNoteFor({ outcome, unsent, phaseOver }) {
  const status = outcome?.status;
  const problem = unsent?.problem ?? null;

  if (status === DRAFT_OUTCOMES.SENDING) return { kind: 'sending', problem: null };
  if (status === DRAFT_OUTCOMES.SENT && (!unsent || phaseOver)) return { kind: 'sent', problem: null };
  if (unsent && phaseOver) return { kind: 'kept', problem };
  if (unsent && status === DRAFT_OUTCOMES.KEPT) return { kind: 'open', problem };
  return null;
}
