import { useEffect, useState, useSyncExternalStore } from 'react';

/**
 * A takeout section's controller, created once, started while the section
 * is mounted and stopped when it leaves (or between StrictMode's two
 * mounts), with its current state.
 * @template C
 * @param {() => C & { store: object, start: Function, stop: Function }} create
 * @returns {[object, C]}
 */
export function useSectionController(create) {
  const [controller] = useState(create);
  const state = useSyncExternalStore(controller.store.subscribe, controller.store.get);

  useEffect(() => {
    controller.start();
    return () => controller.stop();
  }, [controller]);

  return [state, controller];
}
