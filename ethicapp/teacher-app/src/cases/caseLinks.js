// Where the cases pages lead (#1602, epic #1504): the case library with its
// URL state, a case's page, the new case page and a case's editor.
//
// Every link to a cases page goes through these targets, as the designs and
// activities links do (src/designs/designLinks.js,
// src/activities/model/activityLinks.js), so one place decides whether a
// page is React or AngularJS. The designs area, the activities pages, the
// home and the profile's takeout summary take their case targets from here.
//
// The cases pages are AngularJS until each one is ported. The sub-issue that
// ports a page turns its flag on, in the same PR as its switch (the library
// is on since #1604, a case's page since #1606, the editor since #1608):
//
// - `library`, the library at `/cases`, by sub-issue 04 (#1604);
// - `view`, a case's page at `/cases/:id`, by sub-issue 06 (#1606);
// - `editor`, the new case page at `/cases/new` and a case's editor at
//   `/cases/:id/edit`, by sub-issue 08 (#1608).
//
// A target is `{ kind: 'react', to }`, a router path below /teacher/, or
// `{ kind: 'angular', href }`, a full navigation to the AngularJS route;
// `DesignLink` draws one and `followTarget` goes to one (src/designs/).
import { tabSearchValue } from '@ethicapp/teacher-helpers/cases-table.js';
import { querySearchValue, statusFilterSearchValue } from '@ethicapp/teacher-helpers/cases-filters.js';
import { angularHref } from '../shell/navigation.js';

/** Which of the cases pages are React routes. */
export const REACT_CASE_PAGES = Object.freeze({
  // The library, React since sub-issue 04 (#1604).
  library: true,
  // A case's page, React since sub-issue 06 (#1606).
  view: true,
  // The new case page and a case's editor, React since sub-issue 08 (#1608).
  editor: true
});

/** Every flag the targets below read. */
export const CASE_LINK_PAGES = Object.freeze({
  ...REACT_CASE_PAGES
});

// The same path on both apps: the React routes mirror the AngularJS ones
// below /teacher/, as the designs and activities pages did.
function target(route, isReact) {
  return isReact ? { kind: 'react', to: route } : { kind: 'angular', href: angularHref(route) };
}

function idSegment(caseId) {
  return encodeURIComponent(String(caseId));
}

/**
 * The library's URL parameters, each null at its default, as the AngularJS
 * page writes them: `tab` ("shared" or "archived"; "My cases" is the
 * default), `status` (a status filter of "My cases"; "All" is the default)
 * and `q` (the search, trimmed and at most CASES_QUERY_MAX_LENGTH long).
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
export function casesLibraryTarget(query = {}, pages = CASE_LINK_PAGES) {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(casesLibrarySearchParams(query))) {
    if (value !== null) {
      search.set(name, value);
    }
  }
  const queryString = search.toString();
  return target(queryString ? `/cases?${queryString}` : '/cases', pages.library);
}

/** A case's page. */
export function casePageTarget(caseId, pages = CASE_LINK_PAGES) {
  return target(`/cases/${idSegment(caseId)}`, pages.view);
}

/** The new case page. */
export function newCaseTarget(pages = CASE_LINK_PAGES) {
  return target('/cases/new', pages.editor);
}

/** A case's editor. */
export function caseEditorTarget(caseId, pages = CASE_LINK_PAGES) {
  return target(`/cases/${idSegment(caseId)}/edit`, pages.editor);
}
