// The rows of the Activities page and the home (#1578, epic #1503), built
// by the AngularJS pages' plain helpers through `@ethicapp/teacher-helpers`
// (helpers/activities-table.js, activities-filters.js, activity-dates.js),
// so the React pages and the AngularJS ones show the same rows until
// sub-issue 09 moves the helpers here.
//
// `activityTables` sorts the activities of GET /activities into the three
// tabs, newest first. Each row is `buildActivityRow`'s: `id` (the session),
// `activity`, `tab`, `designId`, `caseId`, `code`, `title` ({ name,
// description }), `titleText`, `meta`, `status`, `participants`,
// `launched`, `finished`, `primary` (the one visible action) and `menu` (the
// "⋯" entries, each with `disabled` and its `reason`). Labels are
// translation keys with their parameters, or plain `text`.
//
// `activitiesTabView` is what one tab shows once filtered: its rows, the
// first `visibleCount` of them ("Mostrar más" adds ACTIVITIES_PAGE_SIZE),
// the status chips of "En curso", the footer ("Mostrando n de m" and the
// tab's hint) and the message when the filters leave the tab empty.
import {
  ACTIVITIES_PAGE_SIZE,
  ACTIVITY_TABS,
  buildActivityTables,
  tableColumns
} from '@ethicapp/teacher-helpers/activities-table.js';
import { createActivityDateFormatter } from '@ethicapp/teacher-helpers/activity-dates.js';
import {
  ACTIVITIES_FILTER_ALL,
  filterActivityRows,
  noMatchesKeys,
  ongoingFooterKeys,
  statusFilterChips,
  tabHasStatusFilter
} from '@ethicapp/teacher-helpers/activities-filters.js';

// The footer's hint of "Terminadas" and "Archivadas", as their AngularJS
// fragments say it; "En curso" follows its status filter (ongoingFooterKeys).
const TAB_FOOTER_HINT_KEYS = Object.freeze({
  finished: 'activities_hint_finished',
  archived: 'activities_hint_archived'
});

function footerKeys(tab, status) {
  if (tabHasStatusFilter(tab)) {
    return ongoingFooterKeys(status);
  }
  return { showingKey: 'activities_showing', hintKey: TAB_FOOTER_HINT_KEYS[tab] ?? null };
}

export {
  ACTIVITIES_PAGE_SIZE,
  ACTIVITY_TAB_ARCHIVED,
  ACTIVITY_TAB_FINISHED,
  ACTIVITY_TAB_ONGOING,
  ACTIVITY_TABS,
  ROW_ACTION_ARCHIVE,
  ROW_ACTION_COPY_CODE,
  ROW_ACTION_LAUNCH_AGAIN,
  ROW_ACTION_OPEN_DASHBOARD,
  ROW_ACTION_REPORTS,
  ROW_ACTION_RESTORE,
  ROW_ACTION_VIEW_CASE,
  ROW_ACTION_VIEW_DESIGN,
  tableColumns
} from '@ethicapp/teacher-helpers/activities-table.js';
export {
  ACTIVITIES_FILTER_ALL,
  ACTIVITIES_FILTER_IN_PROGRESS,
  ACTIVITIES_FILTER_NOT_STARTED,
  ACTIVITIES_FILTERS
} from '@ethicapp/teacher-helpers/activities-filters.js';

/**
 * The three tabs' rows, newest first, with dates in `uiLanguage` ("es_CL"
 * or "en_US") relative to `now`, in the browser's time zone unless
 * `timeZone` is given (tests set it). Build them again when the language
 * changes, and to move "today" on.
 * @param {object[]} activities - The rows of GET /activities.
 * @param {{ uiLanguage?: string, now?: Date|number|string, timeZone?: string }} [options]
 * @returns {{ ongoing: object[], finished: object[], archived: object[] }}
 */
export function activityTables(activities, { uiLanguage, now, timeZone } = {}) {
  const dates = createActivityDateFormatter({ uiLanguage, now, timeZone });
  return buildActivityTables(Array.isArray(activities) ? activities : [], dates);
}

/** How many activities each tab holds, before any filter. */
export function activityTabCounts(tables) {
  return Object.fromEntries(ACTIVITY_TABS.map((tab) => [tab, tables?.[tab]?.length ?? 0]));
}

/**
 * Whether the teacher has no activity in any tab: the empty page replaces
 * "En curso" then (#1053). A teacher whose only activities are archived has
 * activities.
 */
export function hasNoActivities(tables) {
  return ACTIVITY_TABS.every((tab) => (tables?.[tab]?.length ?? 0) === 0);
}

/**
 * What a tab shows with the URL's filters. Another tab than "En curso"
 * ignores the status filter, and has no chips.
 * @param {{ ongoing: object[], finished: object[], archived: object[] }} tables
 * @param {string} tab
 * @param {{ status?: string, query?: string, visibleCount?: number }} [filters]
 */
export function activitiesTabView(tables, tab, {
  status = ACTIVITIES_FILTER_ALL,
  query = '',
  visibleCount = ACTIVITIES_PAGE_SIZE
} = {}) {
  const all = Array.isArray(tables?.[tab]) ? tables[tab] : [];
  const rows = filterActivityRows(all, tab, { status, query });
  const hasStatusFilter = tabHasStatusFilter(tab);
  const visibleRows = rows.slice(0, visibleCount);
  return {
    tab,
    columns: tableColumns(tab),
    total: all.length,
    rows,
    visibleRows,
    hasMore: rows.length > visibleCount,
    hasStatusFilter,
    chips: hasStatusFilter ? statusFilterChips(all, status) : [],
    footer: { ...footerKeys(tab, status), params: { shown: visibleRows.length, total: rows.length } },
    hasNoMatches: all.length > 0 && rows.length === 0,
    noMatches: noMatchesKeys(tab)
  };
}
