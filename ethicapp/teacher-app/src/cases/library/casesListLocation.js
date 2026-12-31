// The last URL of the case library (#1604, epic #1504), so the case view's
// "← Cases" returns to the list with the tab and the filters it had
// (`?tab=`, `?status=`, `?q=`). The library remembers its query each time it
// changes (useCasesQuery.js); the case view (#1606, sub-issue 06) reads it
// with `casesListTarget()`.
//
// It lives in the page's memory, as the AngularJS CasesListLocationService
// did: a router navigation keeps it, and a new page load forgets it, so a
// case view opened directly (a bookmark, a reload) returns to "My cases".
//
// The case view returns to the library after deleting its case, with the
// notice that says so (`returnToCasesList`): the notice travels in the
// router's state, and the library shows it when it opens
// (`CASES_LIST_NOTICE_STATE`).
import { followTarget } from '../../designs/designLinks.js';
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

/** The key of the router state that carries a notice to the library. */
export const CASES_LIST_NOTICE_STATE = 'casesListNotice';

/**
 * Goes back to the library as the teacher last left it (`casesListTarget`),
 * with a notice for it to show (a notice of the case model's
 * caseNotices.js), as the case view does after a delete.
 * @param {(to: string, options?: object) => void} navigate - The router's.
 * @param {{ notice?: object|null }} [options]
 * @param {object} [pages] - The React page flags (caseLinks.js).
 */
export function returnToCasesList(navigate, { notice = null } = {}, pages = CASE_LINK_PAGES) {
  const target = casesListTarget(pages);
  if (target.kind === 'react' && notice) {
    navigate(target.to, { state: { [CASES_LIST_NOTICE_STATE]: notice } });
    return;
  }
  followTarget(target, navigate);
}

/** Forgets the last URL, for tests. */
export function forgetCasesList() {
  lastQuery = {};
}
