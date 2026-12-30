import { useEffect, useState, useSyncExternalStore } from 'react';
import { createDesignEditorStore } from './editorStore.js';

/**
 * The editor's store for design `designId`, loaded once it mounts (#1555).
 * The page keys its editor by the id, so another design gets another store.
 * @param {number} designId
 * @param {{ api?: object }} [options] - The designs API, for tests.
 */
export function useDesignEditorStore(designId, { api } = {}) {
  const [store] = useState(() => createDesignEditorStore({ designId, api }));

  useEffect(() => {
    store.load();
  }, [store]);

  return store;
}

/** The store's state, re-rendering on each change. */
export function useEditorState(store) {
  return useSyncExternalStore(store.subscribe, store.getState);
}
