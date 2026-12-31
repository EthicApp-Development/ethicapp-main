import { useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { casesLibrarySearchParams } from '../caseLinks.js';
import { CASES_FILTER_ALL, CASES_TAB_MINE, casesQueryFromSearch } from '../model/index.js';
import { rememberCasesList } from './casesListLocation.js';

/** The URL's query for the library's state, defaults left out. */
function searchOf({ tab, status, query }) {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(casesLibrarySearchParams({ tab, status, q: query }))) {
    if (value !== null) {
      search.set(name, value);
    }
  }
  return search;
}

/**
 * The case library's state in the URL (#1604, epic #1504), as the AngularJS
 * page kept it: the tab (`?tab=`), and the status filter (`?status=`) and
 * search (`?q=`) of "My cases". A tab and a status chip add a history entry,
 * so Back returns to the previous one; typing replaces it. A tab drops the
 * filters, as the tabs' links do.
 *
 * Nothing removes them when the teacher leaves the page: the AngularJS page
 * did, which also stripped a hash bookmark's query (#1576). Each URL of the
 * page is remembered for the case view's "← Cases" (casesListLocation.js).
 */
export function useCasesQuery() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { tab, status, query } = casesQueryFromSearch(searchParams);
  const searchKey = searchParams.toString();

  useEffect(() => {
    rememberCasesList(searchKey);
  }, [searchKey]);

  const change = useCallback((update, { replace = false } = {}) => {
    setSearchParams((current) => searchOf(update(casesQueryFromSearch(current))), { replace });
  }, [setSearchParams]);

  return {
    tab,
    status,
    query,
    selectTab: useCallback((next) => change(() => ({ tab: next, status: CASES_FILTER_ALL, query: '' })), [change]),
    selectStatus: useCallback((filter) => change((current) => ({ ...current, status: filter })), [change]),
    setQuery: useCallback((text) => change((current) => ({ ...current, query: text }), { replace: true }), [change]),
    clearFilters: useCallback(() => change(() => ({ tab: CASES_TAB_MINE, status: CASES_FILTER_ALL, query: '' })), [change])
  };
}
