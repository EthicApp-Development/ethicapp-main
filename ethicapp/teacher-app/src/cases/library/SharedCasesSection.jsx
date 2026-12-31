import { useTranslation } from '../../i18n/useTranslation.js';
import CasesSearch from './CasesSearch.jsx';
import CasesTableFooter from './CasesTableFooter.jsx';
import SharedCasesTable from './SharedCasesTable.jsx';

// The AngularJS page's `ng-model-options="{ debounce: 150 }"` of this search.
export const SHARED_SEARCH_DEBOUNCE_MS = 150;

/**
 * "Shared by others" (#1604, epic #1504), as the AngularJS page drew it
 * (#1016): a banner saying the two ways to use a shared case, a search over
 * the title, the authors and the tags, which stays out of the URL, the
 * table and its footer, and what the tab says when it is empty or when the
 * search matches nothing.
 *
 * - `view`: the tab as casesTabView gives it, filtered by `query`;
 * - `onQueryChange(text)`, `onShowMore`, `busyIds`, `onImport(row)`.
 */
export default function SharedCasesSection({ view, query, onQueryChange, onShowMore, busyIds, onImport }) {
  const { t } = useTranslation();

  return (
    <section className="cases-table-section cases-shared-tab">
      <p className="cases-shared-banner">
        {t('cases_shared_banner_before')}
        <strong>{t('cases_shared_banner_choose')}</strong>
        {t('cases_shared_banner_middle')}
        <strong>{t('cases_shared_banner_copy')}</strong>
        {t('cases_shared_banner_after')}
      </p>

      {view.total > 0 && (
        <div className="cases-table-tools cases-shared-tools">
          <CasesSearch
            id="cases-shared-search"
            className="cases-shared-search"
            label={t('cases_shared_search_label')}
            placeholder={t('cases_shared_search_placeholder')}
            query={query}
            onQueryChange={onQueryChange}
            debounceMs={SHARED_SEARCH_DEBOUNCE_MS}
          />
          <p className="cases-table-order">{t('cases_order_newest')}</p>
        </div>
      )}

      {view.rows.length > 0 && (
        <>
          <SharedCasesTable rows={view.visibleRows} busyIds={busyIds} onImport={onImport} />
          <CasesTableFooter
            shown={view.visibleRows.length}
            total={view.rows.length}
            hasMore={view.hasMore}
            onShowMore={onShowMore}
          />
        </>
      )}

      {view.hasNoMatches && <div className="alert alert-info">{t('cases_shared_no_matches')}</div>}
      {view.total === 0 && <div className="alert alert-info">{t('cases_shared_empty')}</div>}
    </section>
  );
}
