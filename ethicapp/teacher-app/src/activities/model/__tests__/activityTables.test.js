// @vitest-environment node
// The rows of the Activities page and the home by tab, and what a tab shows
// with its filters (#1578).
import { describe, expect, it } from 'vitest';
import {
  ACTIVITIES_PAGE_SIZE,
  ROW_ACTION_ARCHIVE,
  ROW_ACTION_COPY_CODE,
  ROW_ACTION_OPEN_DASHBOARD,
  ROW_ACTION_REPORTS,
  ROW_ACTION_RESTORE,
  activitiesTabView,
  activityTabCounts,
  activityTables,
  hasNoActivities
} from '../index.js';
import { ARCHIVED, BARE, FINISHED, IN_PROGRESS, NOT_STARTED, TABLE_OPTIONS, listedActivity } from './modelFixtures.js';

const ACTIVITIES = [NOT_STARTED, IN_PROGRESS, FINISHED, ARCHIVED, BARE];

describe('activityTables', () => {
  it('sorts the activities into the three tabs, newest first, without rows no action could reach', () => {
    const tables = activityTables([...ACTIVITIES, listedActivity(9, { sessionId: null })], TABLE_OPTIONS);

    expect(tables.ongoing.map((row) => row.id)).toEqual([5, 2, 1]);
    expect(tables.finished.map((row) => row.id)).toEqual([3]);
    expect(tables.archived.map((row) => row.id)).toEqual([4]);
    expect(activityTabCounts(tables)).toEqual({ ongoing: 3, finished: 1, archived: 1 });
  });

  it('gives each row its title, status, participants, dates, visible action and menu', () => {
    const { ongoing, finished, archived } = activityTables(ACTIVITIES, TABLE_OPTIONS);
    const inProgress = ongoing.find((row) => row.id === 2);

    expect(inProgress).toMatchObject({
      tab: 'ongoing',
      designId: 42,
      caseId: 7,
      code: 'k002c',
      titleText: 'Privacidad en apps de salud · Sección 2',
      status: { id: 'in-progress' },
      participants: { key: 'activities_participants_other', params: { count: 14 } },
      primary: { id: ROW_ACTION_OPEN_DASHBOARD }
    });
    expect(inProgress.launched.label).toEqual({ text: '12 dic' });
    expect(finished[0].primary.id).toBe(ROW_ACTION_REPORTS);
    expect(finished[0].finished.label).toEqual({ key: 'activity_date_yesterday', params: { time: '17:30' } });
    expect(finished[0].menu.map((entry) => entry.id)).toContain(ROW_ACTION_ARCHIVE);
    expect(archived[0].primary.id).toBe(ROW_ACTION_RESTORE);
  });

  it('disables the menu entries an activity cannot use, with their reasons', () => {
    const bare = activityTables([BARE], TABLE_OPTIONS).ongoing[0];
    const entries = Object.fromEntries(bare.menu.map((entry) => [entry.id, entry]));

    expect(entries[ROW_ACTION_COPY_CODE]).toMatchObject({ disabled: true, reason: { key: 'activities_menu_no_code' } });
    expect(entries['view-case']).toMatchObject({ disabled: true, reason: { key: 'activities_meta_no_case' } });
    expect(entries['view-design']).toMatchObject({ disabled: true, reason: { key: 'activities_menu_no_design' } });
    expect(entries[ROW_ACTION_REPORTS]).toMatchObject({ disabled: false, reason: null });
  });

  it('dates the rows in English for en_US', () => {
    const [row] = activityTables([IN_PROGRESS], { ...TABLE_OPTIONS, uiLanguage: 'en_US' }).ongoing;

    expect(row.launched.label).toEqual({ text: 'Dec 12' });
  });

  it('treats no list as an empty one, and tells a teacher with no activity at all', () => {
    expect(hasNoActivities(activityTables(undefined, TABLE_OPTIONS))).toBe(true);
    expect(hasNoActivities(activityTables([ARCHIVED], TABLE_OPTIONS))).toBe(false);
  });
});

describe('activitiesTabView', () => {
  const tables = activityTables(ACTIVITIES, TABLE_OPTIONS);

  it('shows "En curso" with its chips, footer and every row by default', () => {
    const view = activitiesTabView(tables, 'ongoing');

    expect(view.rows.map((row) => row.id)).toEqual([5, 2, 1]);
    expect(view.total).toBe(3);
    expect(view.columns.map((column) => column.id)).toEqual(['activity', 'status', 'participants', 'code', 'launched']);
    expect(view.chips).toEqual([
      { id: 'all', key: 'activities_filter_all', count: null, active: true },
      { id: 'not-started', key: 'activities_filter_not_started', count: 2, active: false },
      { id: 'in-progress', key: 'activities_filter_in_progress', count: null, active: false }
    ]);
    expect(view.footer).toEqual({
      showingKey: 'activities_showing', hintKey: 'activities_hint_ongoing', params: { shown: 3, total: 3 }
    });
    expect(view.hasNoMatches).toBe(false);
  });

  it('applies the status filter and the search in "En curso"', () => {
    const notStarted = activitiesTabView(tables, 'ongoing', { status: 'not-started' });
    const searched = activitiesTabView(tables, 'ongoing', { query: 'seccion 2' });

    expect(notStarted.rows.map((row) => row.id)).toEqual([5, 1]);
    expect(notStarted.footer.showingKey).toBe('activities_filter_showing_not_started');
    expect(notStarted.chips.find((chip) => chip.active).id).toBe('not-started');
    expect(searched.rows.map((row) => row.id)).toEqual([2]);
  });

  it('ignores the status filter elsewhere, which has no chips', () => {
    const view = activitiesTabView(tables, 'finished', { status: 'not-started' });

    expect(view.rows.map((row) => row.id)).toEqual([3]);
    expect(view.hasStatusFilter).toBe(false);
    expect(view.chips).toEqual([]);
    expect(view.footer).toMatchObject({ showingKey: 'activities_showing', hintKey: 'activities_hint_finished' });
    expect(activitiesTabView(tables, 'archived').footer.hintKey).toBe('activities_hint_archived');
  });

  it('says when the filters leave a tab with activities empty', () => {
    const ongoing = activitiesTabView(tables, 'ongoing', { query: 'nada que ver' });
    const archived = activitiesTabView(tables, 'archived', { query: 'nada que ver' });

    expect(ongoing.hasNoMatches).toBe(true);
    expect(ongoing.noMatches).toEqual({ messageKey: 'activities_filter_no_matches', clearKey: 'activities_filter_clear' });
    expect(archived.noMatches).toEqual({ messageKey: 'activities_search_no_matches', clearKey: 'activities_search_clear' });
    expect(activitiesTabView(activityTables([], TABLE_OPTIONS), 'ongoing').hasNoMatches).toBe(false);
  });

  it('shows a page of rows at a time', () => {
    const many = Array.from({ length: ACTIVITIES_PAGE_SIZE + 5 }, (_, index) => listedActivity(index + 1));
    const manyTables = activityTables(many, TABLE_OPTIONS);

    const first = activitiesTabView(manyTables, 'ongoing');
    const more = activitiesTabView(manyTables, 'ongoing', { visibleCount: ACTIVITIES_PAGE_SIZE * 2 });

    expect(first.visibleRows).toHaveLength(ACTIVITIES_PAGE_SIZE);
    expect(first.hasMore).toBe(true);
    expect(first.footer.params).toEqual({ shown: ACTIVITIES_PAGE_SIZE, total: ACTIVITIES_PAGE_SIZE + 5 });
    expect(more.visibleRows).toHaveLength(ACTIVITIES_PAGE_SIZE + 5);
    expect(more.hasMore).toBe(false);
  });
});
