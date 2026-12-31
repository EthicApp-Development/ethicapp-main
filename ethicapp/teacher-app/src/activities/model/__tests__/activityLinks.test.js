// @vitest-environment node
// Where the activities pages lead (#1578).
import { describe, expect, it } from 'vitest';
import {
  activitiesPageTarget,
  activityDashboardTarget,
  activityLaunchTarget,
  activityReportsTarget,
  casePageTarget,
  designViewerTarget,
  homeActivityTargets
} from '../index.js';

describe('the activities pages\' links', () => {
  it('lead to the Activities page with its URL state, and to the reports page', () => {
    expect(activitiesPageTarget()).toEqual('/activities');
    expect(activitiesPageTarget({ tab: 'archived', query: 'salud' })).toEqual('/activities?tab=archived&q=salud');
    expect(activitiesPageTarget({ tab: 'finished' })).toEqual('/activities?tab=finished');
    expect(activitiesPageTarget({ status: 'not-started' })).toEqual('/activities?status=not-started');
    expect(activityReportsTarget(12)).toEqual('/activities/12/reports');
  });

  it('lead to the dashboard, the launch wizard, the design viewer and the case view', () => {
    expect(activityDashboardTarget(12)).toEqual('/activities/12');
    expect(activityLaunchTarget(41)).toEqual('/activities/new/41');
    expect(activityLaunchTarget()).toEqual('/activities/new');
    expect(designViewerTarget(41)).toEqual('/designs/41');
    expect(casePageTarget(7)).toEqual('/cases/7');
  });

  it('give the home its links to the Activities page', () => {
    expect(homeActivityTargets()).toEqual({
      ongoing: '/activities',
      notStarted: '/activities?status=not-started',
      finished: '/activities?tab=finished'
    });
  });
});
