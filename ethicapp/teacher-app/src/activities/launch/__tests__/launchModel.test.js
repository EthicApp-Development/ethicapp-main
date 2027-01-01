// @vitest-environment node
// The launch wizard's plain functions (#1581): the step in the URL, and the
// list, preview and route preselection of step 1.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAUNCH_LIST_PAGE_SIZE, designPreview, findDesign, launchList, routePreselection, serviceNamer } from '../launchDesigns.js';
import {
  CHOOSE_STEP,
  LAUNCH_STEP,
  chooseStepParam,
  routeDesignIdOf,
  stepFromSearch,
  withStep
} from '../launchSteps.js';
import { EARLIER_ACTIVITIES, OLDER, READY, TIMED, WITH_AI, WITH_ERRORS, listedDesign } from './launchFixtures.js';

const search = (query) => new URLSearchParams(query);

describe('the step in the URL', () => {
  it('reads `?step=`, else step 2 on the design\'s route and step 1 on the plain one', () => {
    expect(stepFromSearch(search('step=2'))).toBe(LAUNCH_STEP);
    expect(stepFromSearch(search('step=1'), true)).toBe(CHOOSE_STEP);
    expect(stepFromSearch(search(''))).toBe(CHOOSE_STEP);
    expect(stepFromSearch(search(''), true)).toBe(LAUNCH_STEP);
    expect(stepFromSearch(search('step=3'), true)).toBe(LAUNCH_STEP);
    expect(stepFromSearch(search('step=x'))).toBe(CHOOSE_STEP);
  });

  it('writes step 1 as no parameter on the plain route and `1` on the design\'s', () => {
    expect(chooseStepParam(false)).toBeNull();
    expect(chooseStepParam(true)).toBe('1');
    expect(withStep(search('a=1&step=2'), null).toString()).toBe('a=1');
    expect(withStep(search('a=1'), LAUNCH_STEP).toString()).toBe('a=1&step=2');
  });

  it('reads the route\'s design id, null when it is none', () => {
    expect(routeDesignIdOf('7')).toBe(7);
    expect(routeDesignIdOf(undefined)).toBeNull();
    expect(routeDesignIdOf('0')).toBeNull();
    expect(routeDesignIdOf('7x')).toBeNull();
    expect(routeDesignIdOf('-7')).toBeNull();
  });
});

describe('step 1\'s list and preview', () => {
  // A date of the current year is shown without its year, so the clock is
  // set within the fixtures' year.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists the launchable designs by last launch, else creation, and counts those with errors', () => {
    const list = launchList([READY, OLDER, WITH_ERRORS, TIMED], EARLIER_ACTIVITIES, { locale: 'es_CL' });

    expect(list.total).toBe(3);
    expect(list.designsWithErrors).toBe(1);
    expect(list.rows.map((row) => row.id)).toEqual([8, 7, 11]);
    expect(list.rows[0].summary).toEqual({ key: 'launch_wizard_launched_other', params: { count: 2, date: '21 dic' } });
    expect(launchList([READY, OLDER], [], { query: 'verdad', locale: 'es_CL' }).rows.map((row) => row.id)).toEqual([7]);
  });

  it('previews a design with its phases, planned duration, services and launches', () => {
    const { stats } = launchList([TIMED, OLDER, WITH_AI], EARLIER_ACTIVITIES, { locale: 'en_US' });

    const timed = designPreview(TIMED, stats, { locale: 'en_US' });
    expect(timed).toMatchObject({
      id: 11,
      title: 'Con tiempo',
      phaseCount: 2,
      phaseCountKey: 'launch_wizard_phases_other',
      usesAiServices: false,
      associatedCase: null,
      plannedDuration: { totalMinutes: 20, timedPhaseCount: 2, phaseCount: 2 },
      plannedDurationText: { key: 'phase_duration_minutes', values: { minutes: 20 } },
      createdDate: 'Oct 1',
      launch: null
    });
    expect(timed.phases[1]).toMatchObject({ number: 2, isTeam: true, groupSize: 3, chat: true, durationMinutes: 10 });

    expect(designPreview(OLDER, stats, { locale: 'en_US' }).launch)
      .toEqual({ key: 'launch_wizard_launched_other', params: { count: 2, date: 'Dec 21' } });

    const listing = [{ id: 'mock-ai-response-review', ui: { translations: { en_US: { label: 'Reviewer' } } } }];
    const withAi = designPreview(WITH_AI, stats, { locale: 'en_US', serviceName: serviceNamer(listing, 'en_US') });
    expect(withAi.phases[0].services).toEqual([{ id: 'mock-ai-response-review', name: 'Reviewer' }]);
    expect(serviceNamer(null, 'en_US')('mock-ai-response-review')).toBeNull();
    expect(designPreview(null, stats, { locale: 'en_US' })).toBeNull();
  });

  it('preselects the route\'s design when it can be launched, with its row shown', () => {
    const designs = Array.from({ length: 45 }, (_, index) => listedDesign({
      id: index + 1,
      title: `Design ${index + 1}`,
      createdAt: new Date(Date.UTC(2026, 0, 45 - index)).toISOString()
    }));
    const { rows } = launchList(designs, [], { locale: 'en_US' });

    expect(routePreselection(designs, rows, 3)).toEqual({ designId: 3, visibleCount: LAUNCH_LIST_PAGE_SIZE });
    expect(routePreselection(designs, rows, 41)).toEqual({ designId: 41, visibleCount: 3 * LAUNCH_LIST_PAGE_SIZE });
    expect(routePreselection([WITH_ERRORS], [], WITH_ERRORS.id).designId).toBeNull();
    expect(routePreselection(designs, rows, null).designId).toBeNull();
    expect(findDesign(designs, 99)).toBeNull();
  });
});
