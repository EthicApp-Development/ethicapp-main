// Where the cases pages lead (#1602, epic #1504): the case library with its
// URL state, a case's page, the new case page and a case's editor.
//
// Every link to a cases page goes through these targets, as the designs and
// activities links do (src/designs/designLinks.js,
// src/activities/model/activityLinks.js). The designs area, the activities
// pages, the home and the profile's takeout summary take their case targets
// from here.
//
// The pages: the library (`/cases`, #1604), a case's page (`/cases/:id`,
// #1606), and the new case page and a case's editor (`/cases/new` and
// `/cases/:id/edit`, #1608).
//
// A target is `{ kind: 'react', to }`, a router path below /teacher/;
// `DesignLink` draws one and `followTarget` goes to one (src/designs/).
import { tabSearchValue } from './model/casesTable.js';
import { querySearchValue, statusFilterSearchValue } from './model/casesFilters.js';

function target(route) {
  return { kind: 'react', to: route };
}

function idSegment(caseId) {
  return encodeURIComponent(String(caseId));
}

/**
 * The library's URL parameters, each null at its default: `tab` ("shared" or
 * "archived"; "My cases" is the default), `status` (a status filter of "My
 * cases"; "All" is the default) and `q` (the search, trimmed and at most
 * CASES_QUERY_MAX_LENGTH long).
 * @param {{ tab?: string, status?: string, q?: string }} [query]
 * @returns {{ tab: string|null, status: string|null, q: string|null }}
 */
export function casesLibrarySearchParams({ tab, status, q } = {}) {
  return {
    tab: tabSearchValue(tab),
    status: statusFilterSearchValue(status),
    q: querySearchValue(q)
  };
}

/**
 * The library with its URL state (`{ tab, status, q }`); unknown values
 * and defaults are left out of the URL.
 */
export function casesLibraryTarget(query = {}) {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(casesLibrarySearchParams(query))) {
    if (value !== null) {
      search.set(name, value);
    }
  }
  const queryString = search.toString();
  return target(queryString ? `/cases?${queryString}` : '/cases');
}

/** A case's page. */
export function casePageTarget(caseId) {
  return target(`/cases/${idSegment(caseId)}`);
}

/** The new case page. */
export function newCaseTarget() {
  return target('/cases/new');
}

/** A case's editor. */
export function caseEditorTarget(caseId) {
  return target(`/cases/${idSegment(caseId)}/edit`);
}
