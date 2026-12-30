import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import {
  activitiesQueryFromSearch,
  applySearchChange,
  clearFiltersChange,
  searchChange,
  selectStatusChange,
  selectTabChange
} from '../model/index.js';

/**
 * The Activities page's state in the URL (#1579, epic #1503), read and
 * written by model/activitiesQuery.js: the tab (`?tab=`), the status filter
 * of "En curso" (`?status=`) and the search (`?q=`). A tab and a status chip
 * add a history entry; typing replaces it. Nothing removes them when the
 * teacher leaves the page.
 */
export function useActivitiesQuery() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { tab, status, query } = activitiesQueryFromSearch(searchParams);

  const apply = useCallback((change) => {
    setSearchParams((current) => applySearchChange(current, change), { replace: change.replace });
  }, [setSearchParams]);

  return {
    tab,
    status,
    query,
    selectTab: useCallback((next) => apply(selectTabChange(next)), [apply]),
    selectStatus: useCallback((filter) => apply(selectStatusChange(filter)), [apply]),
    setQuery: useCallback((text) => apply(searchChange(text)), [apply]),
    clearFilters: useCallback(() => apply(clearFiltersChange()), [apply])
  };
}
