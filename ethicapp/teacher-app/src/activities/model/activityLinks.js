// Where the activities pages lead (#1578, epic #1503): the Activities page,
// an activity's dashboard and reports page, the launch wizard, a design's
// viewer and a case's page.
//
// Every link the activities, reports, launch and home pages draw goes
// through these targets, as the designs area's links do
// (src/designs/designLinks.js), so one place decides whether a page is React
// or AngularJS. The dashboard, the designs pages, the Activities page and
// the reports page are React routes. The launch wizard stays in AngularJS
// until the sub-issue that ports it turns its flag on:
//
// - `activities`, REACT_ACTIVITY_PAGES, turned on by sub-issue 03 (#1579);
// - `reports`, REACT_ACTIVITY_PAGES, turned on by sub-issue 04 (#1580);
// - `launchWizard`, REACT_DESIGN_PAGES of designLinks.js, by sub-issue 05
//   (#1581): one flag for the designs area's links and these.
//
// Cases stay in AngularJS until epic #1504. A target is `{ kind: 'react',
// to }` or `{ kind: 'angular', href }`; `DesignLink` draws one and
// `followTarget` goes to one (src/designs/).
import {
  REACT_DESIGN_PAGES,
  casePageTarget,
  designViewerTarget,
  launchWizardTarget
} from '../../designs/designLinks.js';
import { angularHref } from '../../shell/navigation.js';
import { activitiesSearchParams } from './activitiesQuery.js';

/** Which of the activities pages are React routes. */
export const REACT_ACTIVITY_PAGES = Object.freeze({
  // The Activities page, a React route since #1579.
  activities: true,
  // The reports page, a React route since #1580.
  reports: true
});

/** Every flag the targets below read, the launch wizard's included. */
export const ACTIVITY_LINK_PAGES = Object.freeze({
  ...REACT_ACTIVITY_PAGES,
  launchWizard: REACT_DESIGN_PAGES.launchWizard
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

/** The launch wizard, for a design or at its first step. */
export function activityLaunchTarget(designId = null, pages = ACTIVITY_LINK_PAGES) {
  return launchWizardTarget(designId, pages);
}

export { casePageTarget, designViewerTarget };
