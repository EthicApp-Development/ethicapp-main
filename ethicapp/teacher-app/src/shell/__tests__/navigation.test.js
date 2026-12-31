import { describe, expect, it } from 'vitest';
import { TEACHER_SOURCE_CATALOGS } from '../../i18n/catalogs.js';
import {
  PROFILE_ENTRY,
  TEACHER_SECTIONS,
  activeSectionId,
  angularHref,
  entryTarget
} from '../navigation.js';

// The navigation map (#1511): each section's current home, AngularJS until
// it is ported. Designs (#1561), Activities (#1579), the launch wizard
// (#1581), the home (#1584) and the case library (#1604) are ported.
describe('the navigation map', () => {
  it('lists the AngularJS sidebar\'s sections, in its order', () => {
    expect(TEACHER_SECTIONS.map((section) => [section.id, section.angularRoute])).toEqual([
      ['home', '/'],
      ['launch-activity', '/activities/new'],
      ['activities', '/activities'],
      ['designs', '/designs'],
      ['cases', '/cases']
    ]);
    expect(Object.isFrozen(TEACHER_SECTIONS)).toBe(true);
    expect(TEACHER_SECTIONS.every((section) => Object.isFrozen(section))).toBe(true);
  });

  it('points every section and the profile at React', () => {
    expect(TEACHER_SECTIONS.map(entryTarget)).toEqual([
      { kind: 'react', to: '/' },
      { kind: 'react', to: '/activities/new' },
      { kind: 'react', to: '/activities' },
      { kind: 'react', to: '/designs' },
      { kind: 'react', to: '/cases' }
    ]);
    expect(entryTarget(PROFILE_ENTRY)).toEqual({ kind: 'react', to: '/profile' });
  });

  it('points a ported section at its React route', () => {
    expect(entryTarget({ angularRoute: '/designs', reactRoute: '/designs' })).toEqual({
      kind: 'react',
      to: '/designs'
    });
    expect(angularHref('/cases/7')).toBe('/home#!/cases/7');
  });

  // The labels are keys built from data, which the catalog key scan of
  // src/i18n/__tests__/catalogKeys.test.js cannot find.
  it.each(['es_CL', 'en_US'])('has a %s label for every entry', (locale) => {
    for (const entry of [...TEACHER_SECTIONS, PROFILE_ENTRY]) {
      expect(TEACHER_SOURCE_CATALOGS[locale][entry.labelKey], entry.labelKey).toEqual(expect.any(String));
    }
  });
});

describe('activeSectionId', () => {
  const ported = [
    { id: 'home', reactRoute: '/' },
    { id: 'launch-activity', reactRoute: '/activities/new' },
    { id: 'activities', reactRoute: '/activities' },
    { id: 'cases', reactRoute: null }
  ];

  it('marks the section whose React route holds the path, the longest first', () => {
    expect(activeSectionId(ported, '/')).toBe('home');
    expect(activeSectionId(ported, '/activities')).toBe('activities');
    expect(activeSectionId(ported, '/activities/42/dashboard')).toBe('activities');
    expect(activeSectionId(ported, '/activities/new')).toBe('launch-activity');
    expect(activeSectionId(ported, '/activities/new/3')).toBe('launch-activity');
  });

  it('marks none for a path outside every React route', () => {
    expect(activeSectionId(ported, '/activitiesx')).toBeNull();
    expect(activeSectionId(ported, '/cases')).toBeNull();
  });

  // The case library is ported (#1604): its React route holds its page.
  it('marks Cases on the case library', () => {
    expect(activeSectionId(TEACHER_SECTIONS, '/cases')).toBe('cases');
    expect(activeSectionId(TEACHER_SECTIONS, '/casesx')).toBeNull();
  });

  // Activities is ported (#1579): its React route holds its page, the
  // activity dashboard (#1535) and its reports page (#1580).
  it('marks Home on the home, the index route (#1584), and nowhere else', () => {
    expect(activeSectionId(TEACHER_SECTIONS, '/')).toBe('home');
    expect(activeSectionId(TEACHER_SECTIONS, '/designs')).toBe('designs');
  });

  it('marks Activities on the React Activities page, the activity dashboard and its reports page', () => {
    expect(activeSectionId(TEACHER_SECTIONS, '/activities')).toBe('activities');
    expect(activeSectionId(TEACHER_SECTIONS, '/activities/42')).toBe('activities');
    expect(activeSectionId(TEACHER_SECTIONS, '/activities/42/reports')).toBe('activities');
    expect(activeSectionId(TEACHER_SECTIONS, '/activitiesx')).toBeNull();
    expect(activeSectionId(TEACHER_SECTIONS, '/dev/activity/42')).toBeNull();
    expect(entryTarget(TEACHER_SECTIONS.find((section) => section.id === 'activities')))
      .toEqual({ kind: 'react', to: '/activities' });
  });

  // Designs is ported (#1561): its React route holds the library, the
  // create page, the viewer and the editor.
  it('marks Designs on the React designs pages', () => {
    for (const path of ['/designs', '/designs/new', '/designs/7', '/designs/7/edit']) {
      expect(activeSectionId(TEACHER_SECTIONS, path), path).toBe('designs');
    }
    expect(activeSectionId(TEACHER_SECTIONS, '/designsx')).toBeNull();
    expect(entryTarget(TEACHER_SECTIONS.find((section) => section.id === 'designs')))
      .toEqual({ kind: 'react', to: '/designs' });
  });

  // The launch wizard is ported (#1581): its React route holds both of its
  // routes, and the dashboard stays in Activities.
  it('marks Launch Activity on the React launch wizard', () => {
    expect(activeSectionId(TEACHER_SECTIONS, '/activities/new')).toBe('launch-activity');
    expect(activeSectionId(TEACHER_SECTIONS, '/activities/new/7')).toBe('launch-activity');
    expect(activeSectionId(TEACHER_SECTIONS, '/activities/42')).toBe('activities');
  });

  it('prefers a React route to a React page', () => {
    const sections = [
      { id: 'launch-activity', reactRoute: '/activities/new' },
      { id: 'activities', reactRoute: null, reactPages: ['/activities/:id'] }
    ];
    expect(activeSectionId(sections, '/activities/new')).toBe('launch-activity');
    expect(activeSectionId(sections, '/activities/42')).toBe('activities');
  });
});
