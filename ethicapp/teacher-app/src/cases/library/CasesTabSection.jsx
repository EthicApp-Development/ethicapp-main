import { querySearchValue } from '@ethicapp/teacher-helpers/cases-filters.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../../designs/DesignLink.jsx';
import { newCaseTarget } from '../caseLinks.js';
import { CASES_TAB_MINE } from '../model/index.js';
import CasesSearch from './CasesSearch.jsx';
import CasesTable from './CasesTable.jsx';
import CasesTableFooter from './CasesTableFooter.jsx';

// How long typing pauses before the search goes into the URL, as the
// AngularJS page's `ng-model-options="{ debounce: 250 }"`.
export const SEARCH_DEBOUNCE_MS = 250;

function urlSearchValue(text) {
  return querySearchValue(text) ?? '';
}

function StatusChips({ chips, onSelect }) {
  const { t } = useTranslation();

  return (
    <div className="cases-filter-chips" role="group" aria-label={t('cases_filter_label')}>
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className={`cases-filter-chip${chip.active ? ' is-active' : ''}`}
          data-filter={chip.id}
          aria-pressed={chip.active ? 'true' : 'false'}
          onClick={() => {
            if (!chip.active) {
              onSelect(chip.id);
            }
          }}
        >
          {t(chip.key)}
          {chip.count !== null && <span className="cases-filter-chip-count"> · {chip.count}</span>}
        </button>
      ))}
    </div>
  );
}

function EmptyTab({ tab }) {
  const { t } = useTranslation();

  if (tab !== CASES_TAB_MINE) {
    return <div className="alert alert-info">{t('empty_archived_cases_message')}</div>;
  }
  return (
    <div className="alert alert-info">
      <span>{t('empty_cases_message')}</span>{' '}
      <DesignLink target={newCaseTarget()}>{t('empty_cases_link')}</DesignLink>.
    </div>
  );
}

/**
 * "My cases" or "Archived" (#1604, epic #1504), from casesTabView (the case
 * model): above a tab with cases, the search and the status chips of "My
 * cases" (#1015) and the order; the line when the filters leave it empty,
 * with "Clear filters"; the table and its footer ("n of m cases · Show
 * more", and in "My cases" what archiving does); and what an empty tab
 * says.
 *
 * - `view`: the tab as casesTabView gives it.
 * - `query`: the URL's search; `onStatusChange`, `onQueryChange`,
 *   `onClearFilters`, `onShowMore`.
 * - `busyIds`, `visibilityOf`, `onAction`, `onToggleSharing`: for the rows.
 */
export default function CasesTabSection({
  view,
  query,
  onStatusChange,
  onQueryChange,
  onClearFilters,
  onShowMore,
  busyIds,
  visibilityOf,
  onAction,
  onToggleSharing
}) {
  const { t } = useTranslation();
  const { tab } = view;
  const mine = tab === CASES_TAB_MINE;

  return (
    <section className={`cases-table-section cases-${mine ? 'own' : 'archived'}-tab`}>
      {view.total > 0 && (
        <div className="cases-table-tools">
          {mine && (
            <div className="cases-filters">
              <CasesSearch
                id="cases-mine-search"
                label={t('cases_search_label')}
                placeholder={t('cases_search_placeholder')}
                query={query}
                onQueryChange={onQueryChange}
                debounceMs={SEARCH_DEBOUNCE_MS}
                normalize={urlSearchValue}
              />
              <StatusChips chips={view.chips} onSelect={onStatusChange} />
            </div>
          )}
          <p className="cases-table-order">{t('cases_order_newest')}</p>
        </div>
      )}

      {view.rows.length > 0 && (
        <>
          <CasesTable
            tab={tab}
            rows={view.visibleRows}
            busyIds={busyIds}
            visibilityOf={visibilityOf}
            onAction={onAction}
            onToggleSharing={onToggleSharing}
          />
          <CasesTableFooter
            shown={view.visibleRows.length}
            total={view.rows.length}
            hasMore={view.hasMore}
            onShowMore={onShowMore}
            hintKey={mine ? 'cases_archive_hint' : null}
          />
        </>
      )}

      {view.hasNoMatches && (
        <div className="cases-no-matches" role="status">
          <span>{t('cases_filter_no_matches')}</span>
          <button type="button" className="btn btn-outline-secondary btn-sm cases-clear-filters" onClick={onClearFilters}>
            {t('cases_filter_clear')}
          </button>
        </div>
      )}

      {view.total === 0 && <EmptyTab tab={tab} />}
    </section>
  );
}
