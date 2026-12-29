import { useMemo, useSyncExternalStore } from 'react';
import { isOneColumnLayout, watchOneColumnLayout } from '@ethicapp/teacher-helpers/activity-dashboard.js';

/** The dashboard's layouts: two columns from 1200 px wide, one below. */
export const DASHBOARD_LAYOUTS = Object.freeze({
  WIDE: 'wide',
  NARROW: 'narrow'
});

function currentWindow() {
  return typeof window === 'undefined' ? null : window;
}

// The same media query as the AngularJS dashboard and the style sheet,
// (min-width: 1200px) (helpers/activity-dashboard.js).
function subscribe(onChange) {
  return watchOneColumnLayout(currentWindow(), () => onChange());
}

function getSnapshot() {
  const win = currentWindow();
  return win && isOneColumnLayout(win) ? DASHBOARD_LAYOUTS.NARROW : DASHBOARD_LAYOUTS.WIDE;
}

/**
 * The dashboard's layout (#1527), re-rendering when the window crosses
 * 1200 px:
 * - `layout`: 'wide' (>= 1200 px: the rail on the left of the main column)
 *   or 'narrow' (< 1200 px: one column, the phase pills above the main tabs
 *   and the rail's cards as collapsed sections under the main area);
 * - `railFolded`: whether the rail is folded into a strip of phase dots,
 *   which the response detail panel does from 1200 px (#1531); false until
 *   that panel exists.
 * @returns {{ layout: 'wide'|'narrow', railFolded: boolean }}
 */
export function useDashboardLayout() {
  const layout = useSyncExternalStore(subscribe, getSnapshot, () => DASHBOARD_LAYOUTS.WIDE);
  return useMemo(() => ({ layout, railFolded: false }), [layout]);
}
