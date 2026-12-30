import {
  queryFromSearch,
  querySearchValue,
  statusFilterFromSearch,
  statusFilterSearchValue
} from '@ethicapp/teacher-helpers/designs-filters.js';
import { tabFromSearch, tabSearchValue } from '@ethicapp/teacher-helpers/designs-table.js';
import { useSearchParams } from 'react-router';
import { designsLibraryTarget } from '../designLinks.js';

/** The router path of a tab's link: the tab alone, without filters, as the AngularJS tabs link. */
export function tabLinkPath(tab) {
  return designsLibraryTarget({ tab: tabSearchValue(tab) }).to;
}

/**
 * The library's state in the URL (#1553, epic #1505), as the AngularJS page
 * keeps it (designs-table.js, designs-filters.js): the tab (`?tab=`), and the
 * status filter (`?status=`) and search (`?q=`) of "My designs". A status
 * chip adds a history entry, so Back returns to the previous filter; typing
 * replaces it instead of adding one per word.
 */
export function useLibraryQuery() {
  const [searchParams, setSearchParams] = useSearchParams();
  const search = Object.fromEntries(searchParams);

  const setParams = (changes, { replace = false } = {}) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      for (const [name, value] of Object.entries(changes)) {
        if (value === null || value === undefined) {
          next.delete(name);
        } else {
          next.set(name, value);
        }
      }
      return next;
    }, { replace });
  };

  return {
    tab: tabFromSearch(search),
    status: statusFilterFromSearch(search),
    query: queryFromSearch(search),
    selectStatus: (filter) => setParams({ status: statusFilterSearchValue(filter) }),
    setQuery: (text) => setParams({ q: querySearchValue(text) }, { replace: true }),
    clearFilters: () => setParams({ status: null, q: null }),
    selectTab: (tab) => setParams({ tab: tabSearchValue(tab) })
  };
}
