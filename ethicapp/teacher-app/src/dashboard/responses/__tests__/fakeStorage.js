// A Web Storage stand-in for tests that need localStorage (#1532). Under
// Node 26 the global `localStorage` is Node's own, undefined unless Node
// runs with --localstorage-file, and it hides happy-dom's; tests install
// this one with `vi.stubGlobal('localStorage', createFakeStorage())`.
import { RESULTS_VIEW_STORAGE_KEY } from '../table/useResultsView.js';

export function createFakeStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    }
  };
}

/** A storage where the teacher already chose `view` (RESULTS_VIEWS). */
export function storageWithResultsView(view) {
  return createFakeStorage({ [RESULTS_VIEW_STORAGE_KEY]: view });
}
