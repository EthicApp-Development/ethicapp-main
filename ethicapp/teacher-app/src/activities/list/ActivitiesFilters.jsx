import { querySearchValue } from '@ethicapp/teacher-helpers/activities-filters.js';
import { useEffect, useState } from 'react';
import { useLatest } from '../../dashboard/bar/useLatest.js';
import { useTranslation } from '../../i18n/useTranslation.js';

// How long typing pauses before the search goes into the URL, as the
// AngularJS page's `ng-model-options="{ debounce: 250 }"`.
export const SEARCH_DEBOUNCE_MS = 250;

/**
 * The search, kept in the URL (`?q=`). The field keeps what is being typed,
 * a trailing space included, while it matches the URL's search; a URL that
 * changes otherwise (Back, Forward, "Quitar filtros") replaces it.
 */
function ActivitiesSearch({ query, onQueryChange }) {
  const { t } = useTranslation();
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
    <div className="activities-search">
      <label htmlFor="activities-search" className="visually-hidden">{t('activities_search_label')}</label>
      <input
        id="activities-search"
        className="form-control"
        type="search"
        autoComplete="off"
        placeholder={t('activities_search_placeholder')}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <i className="fa-solid fa-magnifying-glass activities-search-icon" aria-hidden="true" />
    </div>
  );
}

function StatusChips({ chips, onSelect }) {
  const { t } = useTranslation();

  return (
    <div className="activities-filter-chips" role="group" aria-label={t('activities_filter_label')}>
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className={`activities-filter-chip${chip.active ? ' is-active' : ''}`}
          data-filter={chip.id}
          aria-pressed={chip.active ? 'true' : 'false'}
          onClick={() => {
            if (!chip.active) {
              onSelect(chip.id);
            }
          }}
        >
          {t(chip.key)}
          {chip.count !== null && <span className="activities-filter-chip-count"> · {chip.count}</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * The filter bar of a tab with activities (#1579, epic #1503), as the
 * AngularJS page's (#1051): the search, in every tab, and the status chips
 * of "En curso" (activitiesTabView's `chips`), both in the URL.
 *
 * - `query`, `onQueryChange(text)`, `chips` (none outside "En curso"),
 *   `onStatusChange(filter)`.
 */
export default function ActivitiesFilters({ query, onQueryChange, chips, onStatusChange }) {
  return (
    <div className="activities-filters">
      <ActivitiesSearch query={query} onQueryChange={onQueryChange} />
      {chips.length > 0 && <StatusChips chips={chips} onSelect={onStatusChange} />}
    </div>
  );
}
