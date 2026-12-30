import { useSyncExternalStore } from 'react';

// Three areas from 1200 px (decision 1 of docs/design/design-editor/); below,
// the phase pills and the drawers (frame G).
export const THREE_AREAS_QUERY = '(min-width: 1200px)';

function query() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(THREE_AREAS_QUERY)
    : null;
}

function subscribe(onChange) {
  const list = query();
  list?.addEventListener?.('change', onChange);
  return () => list?.removeEventListener?.('change', onChange);
}

function getSnapshot() {
  return query()?.matches !== false;
}

/** Whether the window holds the editor's three areas (>= 1200 px). */
export function useThreeAreas() {
  return useSyncExternalStore(subscribe, getSnapshot, () => true);
}
