import { filterDesignRows, statusFilterChips } from '@ethicapp/teacher-helpers/designs-filters.js';
import { DESIGNS_TAB_ARCHIVED, DESIGNS_TAB_MINE } from '@ethicapp/teacher-helpers/designs-table.js';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import { newDesignTarget } from '../designLinks.js';
import DesignRow from './DesignRow.jsx';
import MineSearch from './MineSearch.jsx';
import TableFooter from './TableFooter.jsx';
import { useVisibleCount } from './useVisibleCount.js';

function StatusChips({ chips, onSelect }) {
  const { t } = useTranslation();

  return (
    <div className="designs-filter-chips" role="group" aria-label={t('designs_filters_label')}>
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className={`designs-filter-chip${chip.active ? ' is-active' : ''}`}
          aria-pressed={chip.active ? 'true' : 'false'}
          onClick={() => onSelect(chip.id)}
        >
          {t(chip.key)}
          {chip.count !== null && <span className="designs-filter-chip-count"> · {chip.count}</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * "My designs" or "Archived" (#1553, epic #1505): the search and status
 * chips of "My designs" (designs-filters.js), the table, "Show more", and
 * what the tab says when it lists nothing.
 *
 * - `tab`, `rows` (the tab's rows), `status`, `query`, and the URL setters
 *   `onStatusChange`, `onQueryChange`, `onClearFilters`;
 * - `busyIds`, `onAction`, `onSharingChanged`, `onNotice`, `services`: for
 *   the rows.
 */
export default function OwnDesignsSection({
  tab,
  rows,
  status,
  query,
  onStatusChange,
  onQueryChange,
  onClearFilters,
  busyIds,
  onAction,
  onSharingChanged,
  onNotice,
  services
}) {
  const { t } = useTranslation();
  const mine = tab === DESIGNS_TAB_MINE;
  const listed = useMemo(
    () => (mine ? filterDesignRows(rows, { status, query }) : rows),
    [mine, rows, status, query]
  );
  const chips = useMemo(() => statusFilterChips(rows, status), [rows, status]);
  const [visibleCount, showMore] = useVisibleCount(mine ? `${tab}|${status}|${query}` : tab);
  const visible = listed.slice(0, visibleCount);

  return (
    <section className="designs-table-section">
      {rows.length > 0 && (
        <div className="designs-table-tools">
          {mine && (
            <div className="designs-filters">
              <MineSearch query={query} onQueryChange={onQueryChange} />
              <StatusChips chips={chips} onSelect={onStatusChange} />
            </div>
          )}
          <p className="designs-table-order">{t('designs_order_newest')}</p>
        </div>
      )}

      {listed.length > 0 && (
        <>
          <table className="designs-table">
            <caption className="visually-hidden">
              {t(tab === DESIGNS_TAB_ARCHIVED ? 'designs_tab_archived' : 'designs_tab_mine')}
            </caption>
            <thead>
              <tr>
                <th scope="col" className="designs-head-cell designs-col-design">{t('designs_col_design')}</th>
                <th scope="col" className="designs-head-cell designs-col-status">{t('designs_col_status')}</th>
                <th scope="col" className="designs-head-cell designs-col-sharing">{t('designs_col_shared')}</th>
                <th scope="col" className="designs-head-cell designs-col-actions">
                  <span className="visually-hidden">{t('designs_col_actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <DesignRow
                  key={row.id}
                  row={row}
                  busy={busyIds.has(row.id)}
                  onAction={onAction}
                  onSharingChanged={onSharingChanged}
                  onNotice={onNotice}
                  services={services}
                />
              ))}
            </tbody>
          </table>
          <TableFooter
            shown={visible.length}
            total={listed.length}
            onShowMore={showMore}
            hint={mine ? t('designs_archive_hint') : null}
          />
        </>
      )}

      {mine && rows.length > 0 && listed.length === 0 && (
        <div className="designs-no-matches" role="status">
          <span>{t('designs_no_matches')}</span>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClearFilters}>
            {t('designs_clear_filters')}
          </button>
        </div>
      )}
      {mine && rows.length === 0 && (
        <div className="alert alert-info">
          {t('empty_designs_message')} <Link to={newDesignTarget().to}>{t('empty_designs_link')}</Link>.
        </div>
      )}
      {!mine && rows.length === 0 && (
        <div className="alert alert-info">{t('empty_archived_designs_message')}</div>
      )}
    </section>
  );
}
