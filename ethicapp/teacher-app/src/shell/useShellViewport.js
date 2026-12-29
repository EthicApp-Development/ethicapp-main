import { useSyncExternalStore } from 'react';

// The AngularJS shell's breakpoints (ethicapp/frontend/assets/css/custom.css),
// kept in teacher-shell.scss:
// - narrow: the sidebar is hidden and the toggle slides it in;
// - medium: the sidebar shows icons only, whatever the toggle says;
// - wide: the toggle switches between labels and icons only.
export const NARROW_QUERY = '(max-width: 767px)';
export const MEDIUM_QUERY = '(min-width: 768px) and (max-width: 1199px)';

function mediaQueries() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  return [window.matchMedia(NARROW_QUERY), window.matchMedia(MEDIUM_QUERY)];
}

function subscribe(listener) {
  const queries = mediaQueries() ?? [];
  queries.forEach((query) => query.addEventListener('change', listener));
  return () => {
    queries.forEach((query) => query.removeEventListener('change', listener));
  };
}

function getSnapshot() {
  const [narrow, medium] = mediaQueries() ?? [];
  if (narrow?.matches) {
    return 'narrow';
  }
  if (medium?.matches) {
    return 'medium';
  }
  return 'wide';
}

/** `'narrow'`, `'medium'` or `'wide'`, re-rendering when it changes. */
export function useShellViewport() {
  return useSyncExternalStore(subscribe, getSnapshot, () => 'wide');
}
