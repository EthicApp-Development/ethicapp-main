import { useMemo, useSyncExternalStore } from 'react';
import {
  isOneColumnLayout,
  watchOneColumnLayout,
  WIDE_RAIL_MIN_WIDTH
} from '@ethicapp/teacher-helpers/activity-dashboard.js';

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

// From 1600 px the rail keeps its width next to the open side panel; below,
// the panel folds it into phase dots (the style sheet's breakpoint).
const WIDE_RAIL_MEDIA_QUERY = `(min-width: ${WIDE_RAIL_MIN_WIDTH}px)`;

function wideRailQuery() {
  const win = currentWindow();
  return typeof win?.matchMedia === 'function' ? win.matchMedia(WIDE_RAIL_MEDIA_QUERY) : null;
}

function subscribeWideRail(onChange) {
  const query = wideRailQuery();
  if (typeof query?.addEventListener === 'function') {
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }
  const win = currentWindow();
  win?.addEventListener?.('resize', onChange);
  return () => win?.removeEventListener?.('resize', onChange);
}

function getWideRailSnapshot() {
  const query = wideRailQuery();
  if (query) {
    return query.matches;
  }
  const width = currentWindow()?.innerWidth;
  return typeof width === 'number' && width >= WIDE_RAIL_MIN_WIDTH;
}

/**
 * The dashboard's layout (#1527), re-rendering when the window crosses
 * 1200 px:
 * - `layout`: 'wide' (>= 1200 px: the rail on the left of the main column)
 *   or 'narrow' (< 1200 px: one column, the phase pills above the main tabs
 *   and the rail's cards as collapsed sections under the main area);
 * - `railFolded`: whether the rail is folded into a strip of phase dots:
 *   while the response detail panel is open from 1200 px to 1599 px
 *   (#1531), where the panel takes 480 px. From 1600 px the rail keeps its
 *   width next to the 600 px panel; below 1200 px the panel lies over the
 *   table and the rail is under it.
 * @param {{ panelOpen?: boolean }} [options] - `panelOpen`: whether the
 *     response detail panel is open.
 * @returns {{ layout: 'wide'|'narrow', railFolded: boolean }}
 */
export function useDashboardLayout({ panelOpen = false } = {}) {
  const layout = useSyncExternalStore(subscribe, getSnapshot, () => DASHBOARD_LAYOUTS.WIDE);
  const wideRail = useSyncExternalStore(subscribeWideRail, getWideRailSnapshot, () => true);
  const railFolded = Boolean(panelOpen) && layout === DASHBOARD_LAYOUTS.WIDE && !wideRail;
  return useMemo(() => ({ layout, railFolded }), [layout, railFolded]);
}
