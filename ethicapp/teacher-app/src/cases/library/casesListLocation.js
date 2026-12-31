// The last URL of the case library (#1604, epic #1504), so the case view's
// "← Cases" returns to the list with the tab and the filters it had
// (`?tab=`, `?status=`, `?q=`). The library remembers its query each time it
// changes (useCasesQuery.js); the case view (#1606, sub-issue 06) reads it
// with `casesListTarget()`.
//
// It lives in the page's memory, as the AngularJS CasesListLocationService
// did: a router navigation keeps it, and a new page load forgets it, so a
// case view opened directly (a bookmark, a reload) returns to "My cases".
import { CASE_LINK_PAGES, casesLibraryTarget } from '../caseLinks.js';
import { casesQueryFromSearch } from '../model/index.js';

let lastQuery = {};

/**
 * Keeps the library's state from its URL's query (a URLSearchParams or a
 * search string), as casesQueryFromSearch reads it.
 * @param {URLSearchParams|string} search
 */
export function rememberCasesList(search) {
  const params = search instanceof URLSearchParams ? search : new URLSearchParams(String(search ?? ''));
  const { tab, status, query } = casesQueryFromSearch(params);
  lastQuery = { tab, status, q: query };
}

/**
 * The library as the teacher last left it in this page load, else "My
 * cases": a target of caseLinks.js, for `DesignLink` or `followTarget`.
 * @param {object} [pages] - The React page flags (caseLinks.js).
 */
export function casesListTarget(pages = CASE_LINK_PAGES) {
  return casesLibraryTarget(lastQuery, pages);
}

/** Forgets the last URL, for tests. */
export function forgetCasesList() {
  lastQuery = {};
}
