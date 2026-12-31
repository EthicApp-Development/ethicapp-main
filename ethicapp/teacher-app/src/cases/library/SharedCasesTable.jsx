import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../../designs/DesignLink.jsx';
import { casePageTarget } from '../caseLinks.js';
import { CASE_IMPORT_STATE_IMPORTABLE, CASE_IMPORT_STATE_IMPORTED } from '../model/index.js';
import { CaseTitleCell } from './CaseRow.jsx';

/**
 * Import, or "Imported · View copy" once the teacher has a copy, and under
 * it "New design with this case", which uses the case without importing it
 * (#1019).
 */
function SharedCaseActions({ row, busy, onImport }) {
  const { t } = useTranslation();

  return (
    <td className="cases-cell cases-cell-actions cases-shared-cell-actions">
      {row.importState === CASE_IMPORT_STATE_IMPORTABLE && (
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm cases-shared-import"
          data-action="import"
          disabled={busy}
          aria-label={`${t('cases_shared_action_import')}: ${row.title}`}
          onClick={() => onImport(row)}
        >
          <i className="fa-solid fa-download" aria-hidden="true" /> {t('cases_shared_action_import')}
        </button>
      )}
      {row.importState === CASE_IMPORT_STATE_IMPORTED && (
        <span className="cases-shared-imported">
          <span className="cases-shared-imported-label">
            <i className="fa-solid fa-check" aria-hidden="true" /> {t('cases_shared_imported')}
          </span>
          <DesignLink
            target={casePageTarget(row.copyId)}
            className="cases-shared-view-copy"
            data-action="view-copy"
            aria-label={`${t('cases_shared_view_copy')}: ${row.title}`}
          >
            {t('cases_shared_view_copy')}
          </DesignLink>
        </span>
      )}
      {row.newDesignTarget && (
        <DesignLink
          target={row.newDesignTarget}
          className="btn btn-link btn-sm cases-shared-new-design"
          data-action="new-design"
          aria-label={`${t('cases_new_design_action')}: ${row.title}`}
        >
          <i className="fa-solid fa-plus" aria-hidden="true" /> {t('cases_new_design_action')}
        </DesignLink>
      )}
    </td>
  );
}

/**
 * The table of "Shared by others" (#1604, epic #1504), as the AngularJS
 * page drew it (#1016): one row per case another teacher shares, from
 * buildSharedCaseRow (the case model's caseTables), with its author, its
 * license and rights status, and its one import action. Below 1200 px the
 * styles draw each row as a compact row.
 *
 * - `rows` (the rows to draw), `busyIds`, `onImport(row)`.
 */
export default function SharedCasesTable({ rows, busyIds, onImport }) {
  const { t } = useTranslation();

  return (
    <table className="cases-table cases-shared-table">
      <caption className="visually-hidden">{t('cases_tab_shared')}</caption>
      <thead>
        <tr>
          <th scope="col" className="cases-head-cell cases-shared-col-case">{t('cases_col_case')}</th>
          <th scope="col" className="cases-head-cell cases-shared-col-author">{t('cases_shared_col_author')}</th>
          <th scope="col" className="cases-head-cell cases-shared-col-license">{t('cases_shared_col_license')}</th>
          <th scope="col" className="cases-head-cell cases-col-actions">
            <span className="visually-hidden">{t('cases_col_actions')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="cases-row cases-shared-row" data-case-id={row.id}>
            <CaseTitleCell row={row} />
            <td className="cases-cell cases-shared-cell-author">
              <span className="cases-shared-label" aria-hidden="true">{t('cases_shared_col_author')}:</span>{' '}
              {row.author
                ? <span>{row.author}</span>
                : <span className="cases-shared-unknown">{t('cases_shared_author_unknown')}</span>}
            </td>
            <td className="cases-cell cases-shared-cell-license">
              <span className="cases-shared-label" aria-hidden="true">{t('cases_shared_col_license')}:</span>{' '}
              <span className="cases-shared-license">{row.license.key ? t(row.license.key) : row.license.text}</span>{' '}
              <span className="cases-shared-rights">{t(row.rightsKey)}</span>
            </td>
            <SharedCaseActions row={row} busy={busyIds.has(row.id)} onImport={onImport} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}
