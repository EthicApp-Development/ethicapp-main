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
    expect(activitiesPageTarget()).toEqual({ kind: 'react', to: '/activities' });
    expect(activitiesPageTarget({ tab: 'archived', query: 'salud' })).toEqual({ kind: 'react', to: '/activities?tab=archived&q=salud' });
    expect(activitiesPageTarget({ tab: 'finished' })).toEqual({ kind: 'react', to: '/activities?tab=finished' });
    expect(activitiesPageTarget({ status: 'not-started' })).toEqual({ kind: 'react', to: '/activities?status=not-started' });
    expect(activityReportsTarget(12)).toEqual({ kind: 'react', to: '/activities/12/reports' });
  });

  it('lead to the dashboard, the launch wizard, the design viewer and the case view', () => {
    expect(activityDashboardTarget(12)).toEqual({ kind: 'react', to: '/activities/12' });
    expect(activityLaunchTarget(41)).toEqual({ kind: 'react', to: '/activities/new/41' });
    expect(activityLaunchTarget()).toEqual({ kind: 'react', to: '/activities/new' });
    expect(designViewerTarget(41)).toEqual({ kind: 'react', to: '/designs/41' });
    expect(casePageTarget(7)).toEqual({ kind: 'react', to: '/cases/7' });
  });

  it('give the home its links to the Activities page', () => {
    expect(homeActivityTargets()).toEqual({
      ongoing: { kind: 'react', to: '/activities' },
      notStarted: { kind: 'react', to: '/activities?status=not-started' },
      finished: { kind: 'react', to: '/activities?tab=finished' }
    });
  });
});
