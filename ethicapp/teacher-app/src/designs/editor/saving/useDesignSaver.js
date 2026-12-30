import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { createDesignSaver, SAVE_STATUS } from './designSaver.js';

/**
 * The saving controller of the editor's page (#1556), or null where nothing
 * saves (the editor's tests of other sub-issues render it without one).
 */
export const DesignSaverContext = createContext(null);

/** The page's saving controller, or null. */
export function useDesignSaverContext() {
  return useContext(DesignSaverContext);
}

/**
 * A saving controller over the editor's store, following it while mounted.
 * A browser back online tries a due retry at once.
 * @param {object} store - The editor's store.
 * @param {{ api?: object, debounceMs?: number, retryDelaysMs?: number[] }} [options]
 */
export function useDesignSaver(store, options = {}) {
  const [saver] = useState(() => createDesignSaver({ store, ...options }));

  useEffect(() => {
    saver.start();
    const online = () => {
      if (saver.getState().status === SAVE_STATUS.RETRYING) {
        saver.flush();
      }
    };
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('online', online);
      saver.stop();
    };
  }, [saver]);

  return saver;
}

const IDLE_SAVER = Object.freeze({ getState: () => null, subscribe: () => () => {} });

/** The controller's state, re-rendering on each change; null without a controller. */
export function useSaverState(saver) {
  const source = saver ?? IDLE_SAVER;
  return useSyncExternalStore(source.subscribe, source.getState);
}
