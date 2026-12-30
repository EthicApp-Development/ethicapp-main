import { useTranslation } from '../../i18n/useTranslation.js';
import ActivitiesFilters from './ActivitiesFilters.jsx';
import ActivitiesTable from './ActivitiesTable.jsx';

const EMPTY_TAB_KEYS = Object.freeze({
  ongoing: 'activities_empty_ongoing',
  finished: 'activities_empty_finished',
  archived: 'activities_empty_archived'
});

function TabFooter({ footer, hasMore, onShowMore }) {
  const { t } = useTranslation();

  return (
    <div className="activities-table-footer">
      <span>
        {t(footer.showingKey, footer.params)}
        {hasMore && (
          <span>
            {' · '}
            <button type="button" className="btn btn-link activities-show-more" onClick={onShowMore}>
              {t('activities_show_more')}
            </button>
          </span>
        )}
      </span>
      {footer.hintKey && <span className="activities-tab-hint">{t(footer.hintKey)}</span>}
    </div>
  );
}

/**
 * One tab of the Activities page (#1579, epic #1503), from activitiesTabView
 * (model/activityTables.js): above a tab with activities, the filter bar and
 * the order; the line when the filters leave it empty, with "Quitar filtros"
 * or "Quitar búsqueda"; the table, its footer ("Mostrando n de m · Mostrar
 * más" and the tab's hint); and what an empty tab says.
 *
 * - `view`: the tab as activitiesTabView gives it.
 * - `status`, `query`: the URL's filters; `onStatusChange`, `onQueryChange`,
 *   `onClearFilters`, `onShowMore`.
 * - `busyIds`, `onAction`, `onCopyCode`: for the rows.
 */
export default function ActivitiesTabSection({
  view,
  query,
  onStatusChange,
  onQueryChange,
  onClearFilters,
  onShowMore,
  busyIds,
  onAction,
  onCopyCode
}) {
  const { t } = useTranslation();
  const { tab } = view;

  return (
    <section className={`activities-tab-section activities-${tab}-tab`}>
      {view.total > 0 && (
        <div className="activities-table-tools">
          <ActivitiesFilters
            query={query}
            onQueryChange={onQueryChange}
            chips={view.chips}
            onStatusChange={onStatusChange}
          />
          <p className="activities-table-order">{t('activities_order_newest')}</p>
        </div>
      )}

      {view.hasNoMatches && (
        <div className="activities-no-matches" role="status">
          <span>{t(view.noMatches.messageKey)}</span>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClearFilters}>
            {t(view.noMatches.clearKey)}
          </button>
        </div>
      )}

      {view.rows.length > 0 && (
        <>
          <ActivitiesTable
            tab={tab}
            columns={view.columns}
            rows={view.visibleRows}
            busyIds={busyIds}
            onAction={onAction}
            onCopyCode={onCopyCode}
          />
          <TabFooter footer={view.footer} hasMore={view.hasMore} onShowMore={onShowMore} />
        </>
      )}

      {view.total === 0 && <div className="alert alert-info">{t(EMPTY_TAB_KEYS[tab])}</div>}
    </section>
  );
}
