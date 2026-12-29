import { querySearchValue } from '@ethicapp/teacher-helpers/designs-filters.js';
import { useEffect, useState } from 'react';
import { useLatest } from '../../dashboard/bar/useLatest.js';
import SearchField from './SearchField.jsx';

// How long typing pauses before the search goes into the URL, as the
// AngularJS page's `ng-model-options="{ debounce: 250 }"`.
export const SEARCH_DEBOUNCE_MS = 250;

/**
 * The search of "My designs", kept in the URL (`?q=`). The field keeps what
 * is being typed, a trailing space included, while it matches the URL's
 * search; a URL that changes otherwise (Back, Forward) replaces it.
 */
export default function MineSearch({ query, onQueryChange }) {
  const [text, setText] = useState(query);
  const [seenQuery, setSeenQuery] = useState(query);
  const onQueryChangeRef = useLatest(onQueryChange);

  if (query !== seenQuery) {
    setSeenQuery(query);
    if ((querySearchValue(text) ?? '') !== query) {
      setText(query);
    }
  }

  useEffect(() => {
    if ((querySearchValue(text) ?? '') === query) {
      return undefined;
    }
    const timer = setTimeout(() => onQueryChangeRef.current(text), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, query, onQueryChangeRef]);

  return (
    <SearchField
      id="designs-mine-search"
      className="designs-search"
      labelKey="designs_search_label"
      placeholderKey="designs_search_placeholder"
      value={text}
      onChange={setText}
    />
  );
}
