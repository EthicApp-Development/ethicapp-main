// The Activities page's state in the URL (#1578, epic #1503): its tab
// (`?tab=finished|archived`), the status filter of "En curso"
// (`?status=not-started|in-progress`) and the search (`?q=`), as the
// AngularJS page keeps them (helpers/activities-table.js and
// helpers/activities-filters.js, through `@ethicapp/teacher-helpers`).
// Defaults are left out of the URL: "En curso", "Todas" and no search.
//
// How the page changes them, as the AngularJS page does: a tab adds a
// history entry and clears the filters; a status chip adds a history entry;
// typing replaces the entry instead of adding one per word. Each change is
// `{ params, replace }`, `params` the URL parameters to set (a null value
// removes one), for the router's `setSearchParams`, as the designs
// library's useLibraryQuery.js does.
//
// The AngularJS page removed its own parameters when the teacher left it,
// which also stripped the query of a hash bookmark opened from it (#1576).
// A React route keeps its own query, so nothing here removes them.
import { tabFromSearch, tabSearchValue } from '@ethicapp/teacher-helpers/activities-table.js';
import {
  queryFromSearch,
  querySearchValue,
  statusFilterFromSearch,
  statusFilterSearchValue
} from '@ethicapp/teacher-helpers/activities-filters.js';

function searchObject(search) {
  if (search instanceof URLSearchParams) {
    return Object.fromEntries(search);
  }
  return search && typeof search === 'object' ? search : {};
}

/**
 * The page's state from the URL's query: a URLSearchParams or a plain
 * object. Unknown values fall back to the defaults.
 * @returns {{ tab: string, status: string, query: string }}
 */
export function activitiesQueryFromSearch(search) {
  const values = searchObject(search);
  return {
    tab: tabFromSearch(values),
    status: statusFilterFromSearch(values),
    query: queryFromSearch(values)
  };
}

/**
 * The URL parameters of a state, each null at its default.
 * @param {{ tab?: string, status?: string, query?: string }} state
 * @returns {{ tab: string|null, status: string|null, q: string|null }}
 */
export function activitiesSearchParams({ tab, status, query } = {}) {
  return {
    tab: tabSearchValue(tab),
    status: statusFilterSearchValue(status),
    q: querySearchValue(query)
  };
}

/** Another tab: a new history entry, without the filters. */
export function selectTabChange(tab) {
  return { params: { tab: tabSearchValue(tab), status: null, q: null }, replace: false };
}

/** A status chip of "En curso": a new history entry. */
export function selectStatusChange(filter) {
  return { params: { status: statusFilterSearchValue(filter) }, replace: false };
}

/** The search as typed: it replaces the history entry. */
export function searchChange(text) {
  return { params: { q: querySearchValue(text) }, replace: true };
}

/** "Quitar filtros" and "Quitar búsqueda": back to "Todas" and no search. */
export function clearFiltersChange() {
  return { params: { status: null, q: null }, replace: false };
}

/**
 * A URLSearchParams with a change applied, the others kept, for
 * `setSearchParams((current) => applySearchChange(current, change))`.
 */
export function applySearchChange(current, { params }) {
  const next = new URLSearchParams(current);
  for (const [name, value] of Object.entries(params)) {
    if (value === null || value === undefined) {
      next.delete(name);
    } else {
      next.set(name, value);
    }
  }
  return next;
}
