// The design editor's undo history and its list of unsaved changes (#1552,
// epic #1505). Plain immutable values: every function answers a new history
// and never changes the one it receives.
//
// The history holds snapshots: whatever the editor's store keeps of the
// design, such as `{ document, columns }` with the row fields beside the
// document. Snapshots are compared by identity, so the store must replace a
// snapshot to change it, as the model's operations do with documents.
//
// - `present`: the snapshot the editor shows.
// - `past` and `future`: `{ snapshot, change }` entries for undo and redo,
//   `change` being the description (changes.js) of going from that entry's
//   snapshot to the next one.
// - `unsaved`: what changed since the last save, as change descriptions in
//   the order they were made, for the list of a save refused with
//   DESIGN_CHANGED (#1556). An undo or a redo is listed as
//   `{ kind: "undo" | "redo", change }`.
// - `version`: increases with every change, undo and redo. savePoint() reads
//   it with the present snapshot when a save starts, and markSaved() takes
//   that point back once the save succeeds, so changes made while the save
//   was in flight stay unsaved.
//
// Consecutive changes typed into the same field (continuesTyping) stay one
// entry, in `past` and in `unsaved`, so undo goes back to before the field
// was typed in and the list names the field once.
import { CHANGE_KINDS, continuesTyping } from './changes.js';

/** How many changes undo can go back by default. */
export const DEFAULT_HISTORY_LIMIT = 100;

/**
 * A history whose present and last saved snapshot is `snapshot`: a design
 * as loaded, or reloaded after a save refused with DESIGN_CHANGED.
 * @param {unknown} snapshot
 * @param {{ limit?: number }} [options]
 */
export function createHistory(snapshot, { limit = DEFAULT_HISTORY_LIMIT } = {}) {
  return {
    present: snapshot,
    past: [],
    future: [],
    unsaved: [],
    version: 0,
    saved: { version: 0, snapshot },
    limit: Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_HISTORY_LIMIT
  };
}

function lastOf(list) {
  return list.length > 0 ? list[list.length - 1] : null;
}

// The unsaved list after a step to `version`. Back at the saved snapshot,
// nothing is unsaved.
function unsavedAfter(history, present, entry) {
  if (present === history.saved.snapshot) {
    return [];
  }
  return [...history.unsaved, entry];
}

/**
 * Records a change: `next` becomes the present, and `change` its
 * description. A result of the model's operations is recorded as
 * `recordChange(history, nextSnapshot, result.change)`. Nothing is recorded
 * when `change` is null or `next` is the present snapshot. Redo is no longer
 * possible after a change.
 */
export function recordChange(history, next, change) {
  if (!change || next === history.present) {
    return history;
  }
  const version = history.version + 1;
  const previous = lastOf(history.past);
  const pending = lastOf(history.unsaved);

  // Typing into the same field: one entry, from before the field was typed in.
  const past = previous && history.future.length === 0 && continuesTyping(previous.change, change)
    ? [...history.past.slice(0, -1), { snapshot: previous.snapshot, change }]
    : [...history.past, { snapshot: history.present, change }].slice(-history.limit);

  let unsaved;
  if (next === history.saved.snapshot) {
    unsaved = [];
  } else if (pending && continuesTyping(pending.change, change)) {
    unsaved = [...history.unsaved.slice(0, -1), { ...pending, change, lastVersion: version }];
  } else {
    unsaved = [...history.unsaved, { change, firstVersion: version, lastVersion: version }];
  }

  return { ...history, present: next, past, future: [], unsaved, version };
}

export function canUndo(history) {
  return history.past.length > 0;
}

export function canRedo(history) {
  return history.future.length > 0;
}

/** The description of the change undo would revert, or null. */
export function lastChange(history) {
  return lastOf(history.past)?.change ?? null;
}

/** Goes back to the snapshot before the last change. */
export function undo(history) {
  const entry = lastOf(history.past);
  if (!entry) {
    return history;
  }
  const version = history.version + 1;
  return {
    ...history,
    present: entry.snapshot,
    past: history.past.slice(0, -1),
    future: [...history.future, { snapshot: history.present, change: entry.change }],
    unsaved: unsavedAfter(history, entry.snapshot, {
      change: { kind: CHANGE_KINDS.UNDO, change: entry.change },
      firstVersion: version,
      lastVersion: version
    }),
    version
  };
}

/** Applies again the last change undone. */
export function redo(history) {
  const entry = lastOf(history.future);
  if (!entry) {
    return history;
  }
  const version = history.version + 1;
  return {
    ...history,
    present: entry.snapshot,
    past: [...history.past, { snapshot: history.present, change: entry.change }],
    future: history.future.slice(0, -1),
    unsaved: unsavedAfter(history, entry.snapshot, {
      change: { kind: CHANGE_KINDS.REDO, change: entry.change },
      firstVersion: version,
      lastVersion: version
    }),
    version
  };
}

/**
 * What a save starting now sends, and the version to give markSaved() when
 * it succeeds.
 * @returns {{ version: number, snapshot: unknown }}
 */
export function savePoint(history) {
  return { version: history.version, snapshot: history.present };
}

/**
 * After a save of `point` (savePoint()) succeeded: its snapshot is the saved
 * one, and the changes it held leave the unsaved list. A change still being
 * typed when the save started stays listed, since its latest value was not
 * sent. Undo still goes back past the save: the editor then saves the older
 * snapshot.
 */
export function markSaved(history, point) {
  if (!point || point.version < history.saved.version) {
    return history;
  }
  const unsaved = history.present === point.snapshot
    ? []
    : history.unsaved.filter((entry) => entry.lastVersion > point.version);
  return { ...history, unsaved, saved: { version: point.version, snapshot: point.snapshot } };
}

/** Whether the present snapshot is not the last one saved. */
export function hasUnsavedChanges(history) {
  return history.present !== history.saved.snapshot;
}

/** The descriptions of the changes made since the last save, in order. */
export function unsavedChanges(history) {
  return hasUnsavedChanges(history) ? history.unsaved.map((entry) => entry.change) : [];
}
