// Where the activities pages lead (#1578, epic #1503): the Activities page,
// an activity's dashboard and reports page, the launch wizard, a design's
// viewer and a case's page.
//
// Every link the activities, reports, launch and home pages draw goes
// through these targets, as the designs area's links do
// (src/designs/designLinks.js). Every one of these pages is a React route:
// the Activities page (#1579), the dashboard (#1535), the reports page
// (#1580) and the launch wizard (#1581).
//
// A case's page is src/cases/caseLinks.js's target. A target is `{ kind:
// 'react', to }`; `DesignLink` draws one and `followTarget` goes to one
// (src/designs/).
import { casePageTarget } from '../../cases/caseLinks.js';
import { designViewerTarget, launchWizardTarget } from '../../designs/designLinks.js';
import { activitiesSearchParams } from './activitiesQuery.js';

function target(route) {
  return { kind: 'react', to: route };
}

function idSegment(id) {
  return encodeURIComponent(String(id));
}

/**
 * The Activities page with its URL state, `{ tab, status, query }`, as
 * activitiesQuery.js reads it; defaults are left out of the URL.
 */
export function activitiesPageTarget(state = {}) {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(activitiesSearchParams(state))) {
    if (value !== null) {
      search.set(name, value);
    }
  }
  const query = search.toString();
  return target(query ? `/activities?${query}` : '/activities');
}

/** An activity's dashboard. */
export function activityDashboardTarget(sessionId) {
  return target(`/activities/${idSegment(sessionId)}`);
}

/** An activity's reports page. */
export function activityReportsTarget(sessionId) {
  return target(`/activities/${idSegment(sessionId)}/reports`);
}

/** The launch wizard, for a design or at its first step. */
export function activityLaunchTarget(designId = null) {
  return launchWizardTarget(designId);
}

export { casePageTarget, designViewerTarget };
