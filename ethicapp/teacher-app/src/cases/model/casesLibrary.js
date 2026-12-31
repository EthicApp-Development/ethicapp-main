// The rows of the case library (#1602, epic #1504), built by the AngularJS
// Cases page's plain helpers (cases-table.js, cases-shared-table.js,
// cases-filters.js and case-status.js, through @ethicapp/teacher-helpers),
// so both apps show the same rows while the library is AngularJS. Sub-issue
// 09 (#1609) moves the helpers here once no AngularJS page uses them.
//
// `caseTables` sorts the three lists of GET /cases into the tabs, newest
// first, as the AngularJS page's refresh does:
//
// - `mine` and `archived`: `buildCaseRow`'s rows, `id`, `caseItem`, `title`,
//   `meta` (the pages, videos, documents and language), `statusInfo`,
//   `status` (the Status column), `designs` (the Designs column), `primary`
//   (the one visible action), `menu` (the "⋯" entries, each with
//   `disabled`, `danger` and its `reason`) and `sharing` (the switch's
//   `disabled` and `reasonKey`);
// - `shared`: `buildSharedCaseRow`'s rows, `id`, `caseItem`, `title`,
//   `meta`, `author`, `license`, `rightsKey`, `importState` and `copyId` (the
//   teacher's copy), and `newDesignTarget`, "New design with this case" as a
//   target of designs/designLinks.js in place of the helper's
//   `newDesignHref`.
//
// Labels are translation keys with their parameters, or plain `text`.
//
// `casesTabView` is what one tab shows once filtered: its rows, the first
// `visibleCount` of them ("Show more" adds CASES_PAGE_SIZE), and for "My
// cases" its status chips.
import { CASE_STATUS_PROCESSING } from '@ethicapp/teacher-helpers/case-status.js';
import {
  CASES_PAGE_SIZE,
  CASES_TAB_ARCHIVED,
  CASES_TAB_MINE,
  CASES_TAB_SHARED,
  CASES_TABS,
  buildCaseTables,
  tabFromSearch
} from '@ethicapp/teacher-helpers/cases-table.js';
import { buildSharedCaseRows, sharedCaseMatchesSearch } from '@ethicapp/teacher-helpers/cases-shared-table.js';
import {
  CASES_FILTER_ALL,
  filterCaseRows,
  queryFromSearch,
  statusFilterChips,
  statusFilterFromSearch
} from '@ethicapp/teacher-helpers/cases-filters.js';
import { newDesignTarget } from '../../designs/designLinks.js';

export {
  CASE_STATUS_IN_USE,
  CASE_STATUS_PDF_ERROR,
  CASE_STATUS_PROCESSING,
  CASE_STATUS_READY
} from '@ethicapp/teacher-helpers/case-status.js';
export {
  CASES_PAGE_SIZE,
  CASES_TAB_ARCHIVED,
  CASES_TAB_MINE,
  CASES_TAB_SHARED,
  CASES_TABS,
  ROW_ACTION_ARCHIVE,
  ROW_ACTION_DELETE,
  ROW_ACTION_DUPLICATE,
  ROW_ACTION_DUPLICATE_TO_EDIT,
  ROW_ACTION_EDIT,
  ROW_ACTION_NEW_DESIGN,
  ROW_ACTION_REPLACE_PDF,
  ROW_ACTION_RESTORE,
  ROW_ACTION_VIEW,
  languageNamesByCode
} from '@ethicapp/teacher-helpers/cases-table.js';
export {
  CASE_IMPORT_STATE_IMPORTABLE,
  CASE_IMPORT_STATE_IMPORTED
} from '@ethicapp/teacher-helpers/cases-shared-table.js';
export {
  CASES_FILTER_ALL,
  CASES_FILTER_IN_USE,
  CASES_FILTER_PDF_ERROR,
  CASES_FILTER_READY,
  CASES_FILTER_SHARED,
  CASES_FILTERS,
  CASES_QUERY_MAX_LENGTH
} from '@ethicapp/teacher-helpers/cases-filters.js';

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * The library's state from the URL's query, a URLSearchParams or a plain
 * object: `tab` (`?tab=`), `status` (`?status=`, the filter of "My cases")
 * and `query` (`?q=`, its search). Unknown values fall back to "My cases",
 * "All" and no search. caseLinks.js writes them back
 * (casesLibrarySearchParams).
 * @returns {{ tab: string, status: string, query: string }}
 */
export function casesQueryFromSearch(search) {
  const values = search instanceof URLSearchParams
    ? Object.fromEntries(search)
    : (search && typeof search === 'object' ? search : {});
  return {
    tab: tabFromSearch(values),
    status: statusFilterFromSearch(values),
    query: queryFromSearch(values)
  };
}

/**
 * The three tabs' rows, newest first.
 * @param {{ own?: object[], shared?: object[], archived?: object[] }} cases
 *     The lists of casesApi.own(), shared() and archived().
 * @param {Map<string, string>} [languageNames] - Language code → name
 *     (languageNamesByCode of GET /languages); without it a row shows the
 *     language's code.
 * @returns {{ mine: object[], shared: object[], archived: object[] }}
 */
export function caseTables({ own, shared, archived } = {}, languageNames = new Map()) {
  const lists = { own: listOf(own), archived: listOf(archived), shared: listOf(shared) };
  const tables = buildCaseTables(lists, languageNames);
  const sharedRows = buildSharedCaseRows(tables.shared, [...lists.own, ...lists.archived], languageNames)
    .map((row) => {
      const sharedRow = { ...row, newDesignTarget: newDesignTarget({ caseId: row.id }) };
      delete sharedRow.newDesignHref;
      return sharedRow;
    });
  return { ...tables, shared: sharedRows };
}

/** How many cases each tab holds, before any filter. */
export function caseTabCounts(tables) {
  return Object.fromEntries(CASES_TABS.map((tab) => [tab, listOf(tables?.[tab]).length]));
}

/**
 * The cases of "My cases" and "Archived" whose PDF is being rendered: the
 * page asks for their document processing (casesApi.documentProcessing)
 * until none is left, as the AngularJS page polls them.
 * @returns {object[]} The cases, as GET /cases lists them.
 */
export function processingCases(tables) {
  return [...listOf(tables?.[CASES_TAB_MINE]), ...listOf(tables?.[CASES_TAB_ARCHIVED])]
    .filter((row) => row.statusInfo?.status === CASE_STATUS_PROCESSING)
    .map((row) => row.caseItem);
}

function filteredRows(tables, tab, { status, query }) {
  const all = listOf(tables?.[tab]);
  if (tab === CASES_TAB_MINE) {
    return filterCaseRows(all, { status, query });
  }
  if (tab === CASES_TAB_SHARED) {
    return all.filter((row) => sharedCaseMatchesSearch(row, query));
  }
  return all;
}

/**
 * What a tab shows with its filters:
 *
 * - "My cases": the URL's status filter and search, and its chips;
 * - "Shared by others": its own search, which the AngularJS page keeps out
 *   of the URL (over the title, the authors and the tags);
 * - "Archived": every row.
 *
 * @param {{ mine: object[], shared: object[], archived: object[] }} tables
 * @param {string} tab
 * @param {{ status?: string, query?: string, visibleCount?: number }} [filters]
 * @returns {{ tab: string, total: number, rows: object[],
 *     visibleRows: object[], hasMore: boolean, chips: object[],
 *     hasNoMatches: boolean }}
 */
export function casesTabView(tables, tab, {
  status = CASES_FILTER_ALL,
  query = '',
  visibleCount = CASES_PAGE_SIZE
} = {}) {
  const all = listOf(tables?.[tab]);
  const rows = filteredRows(tables, tab, { status, query });
  return {
    tab,
    total: all.length,
    rows,
    visibleRows: rows.slice(0, visibleCount),
    hasMore: rows.length > visibleCount,
    chips: tab === CASES_TAB_MINE ? statusFilterChips(all, status) : [],
    hasNoMatches: all.length > 0 && rows.length === 0
  };
}
