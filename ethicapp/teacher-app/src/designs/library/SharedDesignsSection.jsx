import {
  IMPORT_STATE_IMPORTABLE,
  IMPORT_STATE_IMPORTED,
  IMPORT_STATE_NOT_IMPORTABLE,
  sharedRowMatchesSearch
} from '@ethicapp/teacher-helpers/designs-shared-table.js';
import { useMemo, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../DesignLink.jsx';
import { designViewerTarget } from '../designLinks.js';
import DesignRowMeta from './DesignRowMeta.jsx';
import SearchField from './SearchField.jsx';
import TableFooter from './TableFooter.jsx';
import { useDebouncedValue } from './useDebouncedValue.js';
import { useVisibleCount } from './useVisibleCount.js';

// As the AngularJS page's `ng-model-options="{ debounce: 150 }"`.
const SHARED_SEARCH_DEBOUNCE_MS = 150;

function ImportAction({ row, busy, onImport }) {
  const { t } = useTranslation();
  const importLabel = t('designs_action_import');

  if (row.importState === IMPORT_STATE_IMPORTED) {
    return (
      <span className="designs-imported">
        <span className="designs-imported-label">
          <i className="fa-solid fa-check" aria-hidden="true" /> {t('designs_imported')}
        </span>
        <DesignLink
          target={designViewerTarget(row.copyId)}
          className="designs-imported-link"
          aria-label={`${t('designs_view_copy')}: ${row.title}`}
        >
          {t('designs_view_copy')}
        </DesignLink>
      </span>
    );
  }

  if (row.importState === IMPORT_STATE_NOT_IMPORTABLE) {
    const reasonId = `designs-import-reason-${row.id}`;
    return (
      <span className="designs-not-importable">
        <button type="button" className="btn btn-outline-secondary btn-sm designs-import-button" disabled aria-describedby={reasonId}>
          <i className="fa-solid fa-download" aria-hidden="true" /> {importLabel}
        </button>
        <span className="designs-import-reason" id={reasonId}>{t('designs_import_case_not_public')}</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      className="btn btn-outline-secondary btn-sm designs-import-button"
      disabled={busy || row.importState !== IMPORT_STATE_IMPORTABLE}
      aria-label={`${importLabel}: ${row.title}`}
      onClick={() => onImport(row)}
    >
      <i className="fa-solid fa-download" aria-hidden="true" /> {importLabel}
    </button>
  );
}

/**
 * "Shared by others" (#1553, epic #1505), from designs-shared-table.js: the
 * banner saying what importing does, a search over title, author, case and
 * tags, and one row per design with its one import action.
 *
 * - `rows`: buildSharedRows() of the designs other teachers share.
 * - `busyIds`, `onImport(row)`.
 */
export default function SharedDesignsSection({ rows, busyIds, onImport }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const settledSearch = useDebouncedValue(search, SHARED_SEARCH_DEBOUNCE_MS);
  const listed = useMemo(
    () => rows.filter((row) => sharedRowMatchesSearch(row, settledSearch)),
    [rows, settledSearch]
  );
  const [visibleCount, showMore] = useVisibleCount(`shared|${settledSearch}`);
  const visible = listed.slice(0, visibleCount);

  return (
    <section className="designs-shared-section">
      <p className="designs-shared-banner">
        {t('designs_shared_banner_before')}<strong>{t('designs_shared_banner_copy')}</strong>{t('designs_shared_banner_after')}
      </p>

      {rows.length > 0 && (
        <div className="designs-table-tools designs-shared-tools">
          <SearchField
            id="designs-shared-search"
            className="designs-shared-search"
            labelKey="designs_shared_search_label"
            placeholderKey="designs_shared_search_placeholder"
            value={search}
            onChange={setSearch}
          />
          <p className="designs-table-order">{t('designs_order_newest')}</p>
        </div>
      )}

      {listed.length > 0 && (
        <>
          <table className="designs-table designs-shared-table">
            <caption className="visually-hidden">{t('designs_tab_shared')}</caption>
            <thead>
              <tr>
                <th scope="col" className="designs-head-cell designs-shared-col-design">{t('designs_col_design')}</th>
                <th scope="col" className="designs-head-cell designs-shared-col-author">{t('designs_col_author')}</th>
                <th scope="col" className="designs-head-cell designs-shared-col-license">{t('designs_col_license')}</th>
                <th scope="col" className="designs-head-cell designs-shared-col-actions">
                  <span className="visually-hidden">{t('designs_col_actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id} className="designs-row designs-shared-row">
                  <td className="designs-cell designs-cell-design">
                    <DesignLink target={designViewerTarget(row.id)} className="designs-row-title">{row.title}</DesignLink>
                    <DesignRowMeta row={row} />
                  </td>
                  <td className="designs-cell designs-shared-cell-author">
                    <span className="designs-shared-label" aria-hidden="true">{t('designs_col_author')}:</span>
                    {row.author
                      ? <span>{row.author}</span>
                      : <span className="designs-shared-unknown">{t('designs_author_unknown')}</span>}
                  </td>
                  <td className="designs-cell designs-shared-cell-license">
                    <span className="designs-shared-label" aria-hidden="true">{t('designs_col_license')}:</span>
                    {row.licenseCode}
                  </td>
                  <td className="designs-cell designs-cell-actions designs-shared-cell-actions">
                    <ImportAction row={row} busy={busyIds.has(row.id)} onImport={onImport} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <TableFooter shown={visible.length} total={listed.length} onShowMore={showMore} />
        </>
      )}

      {rows.length > 0 && listed.length === 0 && (
        <div className="alert alert-info">{t('empty_shared_designs_message')}</div>
      )}
      {rows.length === 0 && <div className="alert alert-info">{t('designs_shared_empty')}</div>}
    </section>
  );
}
