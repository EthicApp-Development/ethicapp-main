// Where the activities pages lead (#1578, epic #1503): the Activities page,
// an activity's dashboard and reports page, the launch wizard, a design's
// viewer and a case's page.
//
// Every link the activities, reports, launch and home pages draw goes
// through these targets, as the designs area's links do
// (src/designs/designLinks.js), so one place decides whether a page is React
// or AngularJS. The dashboard, the designs pages, the launch wizard (#1581),
// the Activities page and the reports page are React routes. The flags below
// were turned on by the sub-issue that ported each page:
//
// - `activities`, REACT_ACTIVITY_PAGES, by sub-issue 03 (#1579);
// - `reports`, REACT_ACTIVITY_PAGES, by sub-issue 04 (#1580).
//
// A case's page is src/cases/caseLinks.js's target, AngularJS until epic
// #1504 ports it. A target is `{ kind: 'react', to }` or `{ kind: 'angular',
// href }`; `DesignLink` draws one and `followTarget` goes to one
// (src/designs/).
import { casePageTarget } from '../../cases/caseLinks.js';
import { designViewerTarget, launchWizardTarget } from '../../designs/designLinks.js';
import { angularHref } from '../../shell/navigation.js';
import { activitiesSearchParams } from './activitiesQuery.js';

/** Which of the activities pages are React routes. */
export const REACT_ACTIVITY_PAGES = Object.freeze({
  // The Activities page, a React route since #1579.
  activities: true,
  // The reports page, a React route since #1580.
  reports: true
});

/** Every flag the targets below read. */
export const ACTIVITY_LINK_PAGES = Object.freeze({
  ...REACT_ACTIVITY_PAGES
});

function target(route, isReact) {
  return isReact ? { kind: 'react', to: route } : { kind: 'angular', href: angularHref(route) };
}

function idSegment(id) {
  return encodeURIComponent(String(id));
}

/**
 * The Activities page with its URL state, `{ tab, status, query }`, as
 * activitiesQuery.js reads it; defaults are left out of the URL.
 */
export function activitiesPageTarget(state = {}, pages = ACTIVITY_LINK_PAGES) {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(activitiesSearchParams(state))) {
    if (value !== null) {
      search.set(name, value);
    }
  }
  const query = search.toString();
  return target(query ? `/activities?${query}` : '/activities', pages.activities);
}

/** An activity's dashboard, a React page since #1535. */
export function activityDashboardTarget(sessionId) {
  return target(`/activities/${idSegment(sessionId)}`, true);
}

/** An activity's reports page. */
export function activityReportsTarget(sessionId, pages = ACTIVITY_LINK_PAGES) {
  return target(`/activities/${idSegment(sessionId)}/reports`, pages.reports);
}

/** The launch wizard, for a design or at its first step, a React page since #1581. */
export function activityLaunchTarget(designId = null) {
  return launchWizardTarget(designId);
}

export { casePageTarget, designViewerTarget };
