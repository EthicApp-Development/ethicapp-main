// @vitest-environment node
// Where the activities pages lead, with each page's flag off and on (#1578).
import { describe, expect, it } from 'vitest';
import { REACT_DESIGN_PAGES } from '../../../designs/designLinks.js';
import {
  ACTIVITY_LINK_PAGES,
  REACT_ACTIVITY_PAGES,
  activitiesPageTarget,
  activityDashboardTarget,
  activityLaunchTarget,
  activityReportsTarget,
  casePageTarget,
  designViewerTarget,
  homeActivityTargets
} from '../index.js';

const ALL_REACT = Object.freeze({ activities: true, reports: true, launchWizard: true });

describe('the activities pages\' links', () => {
  it('keep the Activities page and the launch wizard on AngularJS until their switches, and lead to the React reports page (#1580)', () => {
    expect(REACT_ACTIVITY_PAGES).toEqual({ activities: false, reports: true });
    expect(ACTIVITY_LINK_PAGES).toEqual({
      activities: false, reports: true, launchWizard: REACT_DESIGN_PAGES.launchWizard
    });
    expect(activitiesPageTarget()).toEqual({ kind: 'angular', href: '/home#!/activities' });
    expect(activitiesPageTarget({ tab: 'archived', query: 'salud' })).toEqual({ kind: 'angular', href: '/home#!/activities?tab=archived&q=salud' });
    expect(activityReportsTarget(12)).toEqual({ kind: 'react', to: '/activities/12/reports' });
    expect(activityLaunchTarget(41)).toEqual({ kind: 'angular', href: '/home#!/activities/new/41' });
    expect(activityLaunchTarget()).toEqual({ kind: 'angular', href: '/home#!/activities/new' });
  });

  it('lead to the React pages once their flags are on', () => {
    expect(activitiesPageTarget({ tab: 'finished' }, ALL_REACT)).toEqual({ kind: 'react', to: '/activities?tab=finished' });
    expect(activitiesPageTarget({ status: 'not-started' }, ALL_REACT)).toEqual({ kind: 'react', to: '/activities?status=not-started' });
    expect(activityReportsTarget(12, ALL_REACT)).toEqual({ kind: 'react', to: '/activities/12/reports' });
    expect(activityLaunchTarget(41, ALL_REACT)).toEqual({ kind: 'react', to: '/activities/new/41' });
  });

  it('turn each page on by its own flag', () => {
    const reportsOnly = { activities: false, reports: true, launchWizard: false };

    expect(activityReportsTarget(12, reportsOnly).kind).toBe('react');
    expect(activitiesPageTarget({}, reportsOnly).kind).toBe('angular');
    expect(activityLaunchTarget(41, reportsOnly).kind).toBe('angular');
  });

  it('keep the dashboard and the design viewer on React, and cases on AngularJS, whatever the flags', () => {
    expect(activityDashboardTarget(12)).toEqual({ kind: 'react', to: '/activities/12' });
    expect(designViewerTarget(41)).toEqual({ kind: 'react', to: '/designs/41' });
    expect(casePageTarget(7)).toEqual({ kind: 'angular', href: '/home#!/cases/7' });
  });

  it('give the home its links to the Activities page, as the AngularJS home has them', () => {
    expect(homeActivityTargets()).toEqual({
      ongoing: { kind: 'angular', href: '/home#!/activities' },
      notStarted: { kind: 'angular', href: '/home#!/activities?status=not-started' },
      finished: { kind: 'angular', href: '/home#!/activities?tab=finished' }
    });
    expect(homeActivityTargets(ALL_REACT)).toEqual({
      ongoing: { kind: 'react', to: '/activities' },
      notStarted: { kind: 'react', to: '/activities?status=not-started' },
      finished: { kind: 'react', to: '/activities?tab=finished' }
    });
  });
});
