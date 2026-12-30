// The design editor's saving controller (#1556, epic #1505; decision 2 and
// frame I of docs/design/design-editor/). Plain JavaScript over the editor's
// store, with no React: `start()`, `stop()`, `getState()`, `subscribe()`.
//
// - A change typed into a field, or any other change that is not structural,
//   is saved `debounceMs` (about a second) after the last one.
// - A structural change (a phase or a question added, duplicated, moved or
//   deleted, or the undo or redo of one) is saved at once, with whatever
//   was typed before it.
// - One save is in flight at a time, as in the AngularJS editor (#1458).
//   Changes made meanwhile go in the next save, which sends the latest
//   snapshot.
// - Every save sends the content revision of the last load or save
//   (#1438). A save refused with 409 DESIGN_CHANGED stops the saving and
//   makes the editor read-only until "Recargar el diseño" loads it again.
// - A network failure or a 5xx answer is tried again after a growing delay,
//   `retryDelaysMs`, the last one repeating. Changes made meanwhile wait for
//   that retry, which sends them too; `flush()` tries at once.
// - Nothing is sent while a field holds a value the server would refuse
//   (`state.typingProblems` of the store, the AngularJS editor's
//   `typingProblemKey`), nor while the store is read-only.
//
// The other refusals are in saveFailures.js.
import {
  hasUnsavedChanges,
  isStructuralChange
} from '../../model/index.js';
import { designsApi as defaultDesignsApi } from '../../api/designsApi.js';
import { EDITOR_STATUS, saveFieldsOf } from '../editorStore.js';
import { SAVE_FAILURES, saveFailureOf } from './saveFailures.js';

export const SAVE_STATUS = Object.freeze({
  // Nothing changed since the design loaded.
  IDLE: 'idle',
  // Changes wait for the teacher to stop typing.
  PENDING: 'pending',
  // A save is in flight.
  SAVING: 'saving',
  // Every change is saved.
  SAVED: 'saved',
  // The last save failed on the network or the server; another try is due.
  RETRYING: 'retrying',
  // A field holds a value the server would refuse (store.typingProblems).
  WAITING: 'waiting',
  // The last save was refused; the next change tries again.
  REFUSED: 'refused',
  // A save was refused with DESIGN_CHANGED: nothing more is sent.
  CONFLICT: 'conflict'
});

export const DEFAULT_SAVE_DEBOUNCE_MS = 1000;
export const DEFAULT_RETRY_DELAYS_MS = Object.freeze([2000, 4000, 8000, 16000, 30000]);

const TIMER_DEBOUNCE = 'debounce';
const TIMER_RETRY = 'retry';

function problemCount(state) {
  return Object.keys(state.typingProblems ?? {}).length;
}

function sameState(left, right) {
  return Object.keys(right).every((key) => left[key] === right[key]);
}

/**
 * @param {object} options
 * @param {object} options.store - The editor's store (createDesignEditorStore).
 * @param {{ update: Function }} [options.api] - The designs API.
 * @param {number} [options.debounceMs]
 * @param {number[]} [options.retryDelaysMs]
 */
export function createDesignSaver({
  store,
  api = defaultDesignsApi,
  debounceMs = DEFAULT_SAVE_DEBOUNCE_MS,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS
}) {
  const listeners = new Set();
  let unsubscribe = null;
  // Results of saves started before a reload or a stop are ignored.
  let generation = 0;
  let timer = null;
  let timerKind = null;
  let inFlight = false;
  // A save was asked for while another was in flight.
  let queued = false;
  let attempt = 0;
  let retryInMs = null;
  let savedOnce = false;
  let conflict = null;
  let message = null;
  let lastAnswer = null;
  let lastVersionSeen = null;
  let lastProblemCount = 0;

  let state = Object.freeze({
    status: SAVE_STATUS.IDLE,
    pending: false,
    attempt: 0,
    retryInMs: null,
    message: null,
    conflict: null,
    lastAnswer: null
  });

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = null;
    timerKind = null;
  }

  function hasChanges(editorState) {
    return editorState.status === EDITOR_STATUS.READY && editorState.history !== null
      && hasUnsavedChanges(editorState.history);
  }

  function statusOf(editorState) {
    if (conflict) {
      return SAVE_STATUS.CONFLICT;
    }
    if (inFlight) {
      return SAVE_STATUS.SAVING;
    }
    if (timerKind === TIMER_RETRY) {
      return SAVE_STATUS.RETRYING;
    }
    if (!hasChanges(editorState)) {
      return savedOnce ? SAVE_STATUS.SAVED : SAVE_STATUS.IDLE;
    }
    if (problemCount(editorState) > 0) {
      return SAVE_STATUS.WAITING;
    }
    if (timerKind === TIMER_DEBOUNCE) {
      return SAVE_STATUS.PENDING;
    }
    return message ? SAVE_STATUS.REFUSED : SAVE_STATUS.PENDING;
  }

  // Recomputes the state from what the controller and the store hold.
  function refresh() {
    const editorState = store.getState();
    // Back at the saved snapshot (an undo), a refusal of the undone change
    // no longer applies; what the editor did by itself (the case cleared)
    // stays until dismissed.
    if (message && !message.sticky && !conflict && !hasChanges(editorState) && !inFlight) {
      message = null;
    }
    const next = {
      status: statusOf(editorState),
      pending: inFlight || hasChanges(editorState),
      attempt,
      retryInMs: timerKind === TIMER_RETRY ? retryInMs : null,
      message,
      conflict,
      lastAnswer
    };
    if (sameState(state, next)) {
      return;
    }
    state = Object.freeze(next);
    listeners.forEach((listener) => listener());
  }

  function startTimer(kind, delay) {
    clearTimer();
    timerKind = kind;
    timer = setTimeout(() => {
      timer = null;
      timerKind = null;
      runSave();
    }, delay);
  }

  // Saves after `delay`, or at once. A retry that is due keeps its delay:
  // it sends the latest snapshot anyway.
  function scheduleSave(delay) {
    if (timerKind === TIMER_RETRY) {
      return;
    }
    if (delay <= 0) {
      clearTimer();
      runSave();
      return;
    }
    startTimer(TIMER_DEBOUNCE, delay);
  }

  function runSave() {
    if (!unsubscribe || conflict) {
      refresh();
      return;
    }
    const editorState = store.getState();
    if (editorState.readOnly || !hasChanges(editorState) || problemCount(editorState) > 0) {
      refresh();
      return;
    }
    if (inFlight) {
      queued = true;
      refresh();
      return;
    }
    if (timerKind === TIMER_DEBOUNCE) {
      clearTimer();
    }
    const point = store.savePoint();
    const fields = saveFieldsOf(point.snapshot, editorState.contentRevision);
    const current = generation;
    inFlight = true;
    refresh();
    Promise.resolve()
      .then(() => api.update(editorState.designId, fields))
      .then(
        (answer) => saved(current, point, answer),
        (error) => failed(current, error)
      );
  }

  function saved(current, point, answer) {
    if (current !== generation) {
      return;
    }
    inFlight = false;
    attempt = 0;
    savedOnce = true;
    lastAnswer = answer ?? null;
    if (message && !message.sticky) {
      message = null;
    }
    // The completeness the save stored follows it into the problems (#1559).
    store.markSaved(point, {
      contentRevision: answer?.contentRevision,
      complete: answer?.complete,
      completenessErrors: answer?.completenessErrors
    });
    if (queued) {
      queued = false;
      runSave();
      return;
    }
    refresh();
  }

  function failed(current, error) {
    if (current !== generation) {
      return;
    }
    inFlight = false;
    queued = false;
    const failure = saveFailureOf(error);
    switch (failure.kind) {
      case SAVE_FAILURES.CONFLICT:
        clearTimer();
        conflict = { contentRevision: failure.refusal.contentRevision };
        message = { messageKey: failure.messageKey, tone: 'warning', code: failure.refusal.code };
        store.setReadOnly(true);
        break;
      case SAVE_FAILURES.RETRY:
        attempt += 1;
        retryInMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length) - 1];
        startTimer(TIMER_RETRY, retryInMs);
        break;
      case SAVE_FAILURES.CASE_NOT_AVAILABLE:
        attempt = 0;
        message = { messageKey: failure.messageKey, tone: 'warning', code: failure.refusal.code, sticky: true };
        // A change like any other: it is saved after the debounce.
        store.setColumn('caseId', null);
        break;
      case SAVE_FAILURES.CASE_LOCKED:
        attempt = 0;
        message = { messageKey: failure.messageKey, tone: 'warning', code: failure.refusal.code, sticky: true };
        restoreStoredColumns();
        store.lockColumns();
        break;
      default:
        attempt = 0;
        message = {
          messageKey: failure.messageKey,
          tone: 'danger',
          code: failure.refusal?.code ?? null,
          errors: failure.refusal?.errors ?? [],
          warnings: failure.refusal?.warnings ?? []
        };
        if (!failure.refusal) {
          console.error('[designSaver] The design could not be saved.', error);
        }
    }
    refresh();
  }

  // The case and the language as last loaded or saved, as the AngularJS
  // editor's lockColumns() shows them after DESIGN_CASE_LOCKED.
  function restoreStoredColumns() {
    const { history, columns } = store.getState();
    const stored = history?.saved.snapshot.columns;
    if (!stored) {
      return;
    }
    if (stored.caseId !== columns.caseId) {
      store.setColumn('caseId', stored.case);
    }
    if (stored.languageCode !== columns.languageCode) {
      store.setColumn('languageCode', stored.languageCode);
    }
  }

  function reset() {
    generation += 1;
    clearTimer();
    inFlight = false;
    queued = false;
    attempt = 0;
    retryInMs = null;
    savedOnce = false;
    conflict = null;
    message = null;
    lastAnswer = null;
    lastVersionSeen = null;
    lastProblemCount = 0;
  }

  function onStoreChange() {
    const editorState = store.getState();
    if (editorState.status !== EDITOR_STATUS.READY) {
      // Loading again ("Recargar el diseño"): everything starts over.
      if (editorState.status === EDITOR_STATUS.LOADING) {
        reset();
      }
      refresh();
      return;
    }
    const applied = editorState.lastApplied;
    if (applied && applied.version !== lastVersionSeen) {
      lastVersionSeen = applied.version;
      if (!conflict) {
        scheduleSave(isStructuralChange(applied.change) ? 0 : debounceMs);
      }
    }
    const problems = problemCount(editorState);
    if (lastProblemCount > 0 && problems === 0 && timerKind === null && !conflict) {
      // The field that held the problem is fixed: save what waited.
      scheduleSave(debounceMs);
    }
    lastProblemCount = problems;
    refresh();
  }

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** Starts following the store. */
    start() {
      if (unsubscribe) {
        return;
      }
      const editorState = store.getState();
      lastVersionSeen = editorState.lastApplied?.version ?? null;
      lastProblemCount = problemCount(editorState);
      unsubscribe = store.subscribe(onStoreChange);
      refresh();
    },

    /** Stops: nothing more is saved, and a save in flight is ignored. */
    stop() {
      unsubscribe?.();
      unsubscribe = null;
      generation += 1;
      clearTimer();
      inFlight = false;
      queued = false;
      refresh();
    },

    /** Saves now: a change waiting for the debounce, or a retry that is due. */
    flush() {
      if (timerKind !== null) {
        clearTimer();
      }
      runSave();
    },

    /** Whether leaving now would lose something: unsaved changes, or a save in flight. */
    hasPendingWork() {
      return inFlight || hasChanges(store.getState());
    },

    /** Forgets the message of a refusal the editor handled by itself. */
    dismissMessage() {
      if (message && !conflict) {
        message = null;
        refresh();
      }
    }
  };
}
