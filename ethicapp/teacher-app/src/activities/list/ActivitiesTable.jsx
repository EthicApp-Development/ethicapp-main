import { useTranslation } from '../../i18n/useTranslation.js';
import { ACTIVITY_TAB_ONGOING } from '../model/index.js';
import ActivityRow from './ActivityRow.jsx';

// The code's column, in "En curso" only (tableColumns of
// helpers/activities-table.js).
const COLUMN_CODE = 'code';

const CAPTION_KEYS = Object.freeze({
  ongoing: 'activities_tab_ongoing',
  finished: 'activities_tab_finished',
  archived: 'activities_tab_archived'
});

/**
 * The table of one tab (#1579, epic #1503), as the AngularJS
 * `activities-table` component draws it: the tab's columns (activitiesTabView's
 * `columns`), a row per activity, and an actions column without a visible
 * header. "Terminadas" and "Archivadas" share one layout, with the end in
 * place of the launch.
 *
 * - `tab`, `columns`, `rows` (the rows to draw), `busyIds`, `onAction`,
 *   `onCopyCode`.
 * - `captionKey`: the table's hidden caption, the tab's name unless given
 *   (the home names its sections, #1584).
 */
export default function ActivitiesTable({ tab, columns, rows, busyIds, onAction, onCopyCode, captionKey }) {
  const { t } = useTranslation();
  const ongoing = tab === ACTIVITY_TAB_ONGOING;
  const showCode = columns.some((column) => column.id === COLUMN_CODE);

  return (
    <table className={`activities-table ${ongoing ? 'activities-table-ongoing' : 'activities-table-finished'}`}>
      <caption className="visually-hidden">{t(captionKey ?? CAPTION_KEYS[tab])}</caption>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column.id} scope="col" className={`activities-head-cell activities-col-${column.id}`}>{t(column.key)}</th>
          ))}
          <th scope="col" className="activities-head-cell activities-col-actions">
            <span className="visually-hidden">{t('activities_col_actions')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <ActivityRow
            key={row.id}
            row={row}
            showCode={showCode}
            dateField={ongoing ? 'launched' : 'finished'}
            busy={busyIds.has(row.id)}
            onAction={onAction}
            onCopyCode={onCopyCode}
          />
        ))}
      </tbody>
    </table>
  );
}
