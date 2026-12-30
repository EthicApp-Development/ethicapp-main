// The small store the two takeout sections keep their state in (#1582): a
// plain object replaced on each change, which React reads with
// useSyncExternalStore (useSectionController.js). The sections' controllers
// update it from promises and timers, outside React, as the AngularJS
// controllers updated their `vm`.

/**
 * @template T
 * @param {T} initial
 */
export function createSectionStore(initial) {
  let state = initial;
  const listeners = new Set();

  return {
    get: () => state,
    /** Merges `patch` into the state and tells the listeners. */
    set(patch) {
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener());
    },
    /** Tells the listeners without a change, for a state read with the clock. */
    touch() {
      state = { ...state };
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}
