import { useTranslation } from '../../i18n/useTranslation.js';
import { CASES_TAB_ARCHIVED } from '../model/index.js';
import CaseRow from './CaseRow.jsx';

/**
 * The table of "My cases" or "Archived" (#1604, epic #1504), as the
 * AngularJS `cases-table` fragment drew it: the case, its status, the
 * designs that use it, its sharing, and an actions column without a visible
 * header.
 *
 * - `tab`, `rows` (the rows to draw), `busyIds`;
 * - `visibilityOf(row)`: what the row's switch shows;
 * - `onAction(row, action)`, `onToggleSharing(row)`.
 */
export default function CasesTable({ tab, rows, busyIds, visibilityOf, onAction, onToggleSharing }) {
  const { t } = useTranslation();

  return (
    <table className="cases-table">
      <caption className="visually-hidden">{t(tab === CASES_TAB_ARCHIVED ? 'cases_tab_archived' : 'cases_tab_mine')}</caption>
      <thead>
        <tr>
          <th scope="col" className="cases-head-cell cases-col-case">{t('cases_col_case')}</th>
          <th scope="col" className="cases-head-cell cases-col-status">{t('cases_col_status')}</th>
          <th scope="col" className="cases-head-cell cases-col-designs">{t('cases_col_designs')}</th>
          <th scope="col" className="cases-head-cell cases-col-sharing">{t('cases_col_shared')}</th>
          <th scope="col" className="cases-head-cell cases-col-actions">
            <span className="visually-hidden">{t('cases_col_actions')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <CaseRow
            key={row.id}
            row={row}
            visibility={visibilityOf(row)}
            busy={busyIds.has(row.id)}
            onAction={onAction}
            onToggleSharing={onToggleSharing}
          />
        ))}
      </tbody>
    </table>
  );
}
