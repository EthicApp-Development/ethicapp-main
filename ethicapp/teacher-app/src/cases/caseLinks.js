// Where the cases pages lead (#1602, epic #1504): the case library with its
// URL state, a case's page, the new case page and a case's editor.
//
// Every link to a cases page goes through these targets, as the designs and
// activities links do (src/designs/designLinks.js,
// src/activities/model/activityLinks.js). The designs area, the activities
// pages, the home and the profile's takeout summary take their case targets
// from here.
//
// Every cases page is a React route, so every flag of REACT_CASE_PAGES is
// on: `library` (`/cases`, #1604), `view` (`/cases/:id`, #1606) and
// `editor` (`/cases/new` and `/cases/:id/edit`, #1608).
//
// A target is `{ kind: 'react', to }`, a router path below /teacher/;
// `DesignLink` draws one and `followTarget` goes to one (src/designs/). The
// flags, the `pages` parameters and the `{ kind: 'angular', href }` targets
// they would give with a flag off remain as part of one mechanism shared
// with activityLinks.js (REACT_ACTIVITY_PAGES) and the shell's navigation
// map (shell/navigation.js): epic #1506 removes it in one piece with the
// /home shell.
import { tabSearchValue } from './model/casesTable.js';
import { querySearchValue, statusFilterSearchValue } from './model/casesFilters.js';
import { angularHref } from '../shell/navigation.js';

/** Which of the cases pages are React routes. */
export const REACT_CASE_PAGES = Object.freeze({
  // The library (#1604).
  library: true,
  // A case's page (#1606).
  view: true,
  // The new case page and a case's editor (#1608).
  editor: true
});

/** Every flag the targets below read. */
export const CASE_LINK_PAGES = Object.freeze({
  ...REACT_CASE_PAGES
});

// One path for both kinds: the React route below /teacher/, or the same
// hash route below /home#!, which leads to it (router/legacyHashRoutes.js).
function target(route, isReact) {
  return isReact ? { kind: 'react', to: route } : { kind: 'angular', href: angularHref(route) };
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
