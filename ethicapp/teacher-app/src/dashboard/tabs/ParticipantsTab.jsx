import { useMemo, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useHiddenNames } from '../responses/hiddenNames.jsx';
import { useActivitySnapshot } from '../state/hooks.js';
import { selectParticipants } from '../state/selectors.js';
import {
  PARTICIPANT_SORT_FIELDS,
  participantRoleKey,
  participantRows,
  sortParticipantRows
} from './participantsTable.js';
import './dashboard-tabs.scss';

// A column header that orders the table, with its direction for assistive
// technology (aria-sort) and as an icon.
function SortableHeader({ field, label, sort, onSort }) {
  const active = sort.field === field;
  const direction = sort.reverse ? 'descending' : 'ascending';

  return (
    <th scope="col" aria-sort={active ? direction : undefined}>
      <button type="button" className="btn btn-link dashboard-participants-sort" onClick={() => onSort(field)}>
        {label}
        {active && (
          <i
            className={`fa-solid ${sort.reverse ? 'fa-sort-down' : 'fa-sort-up'} dashboard-participants-sort-icon`}
            aria-hidden="true"
          />
        )}
      </button>
    </th>
  );
}

/**
 * The dashboard's Participantes tab (#1530, epic #1502): the session's
 * users, live from the activity's store, as the AngularJS `connected-users`
 * directive lists them: name, email, role and device, ordered by name or
 * role. A participant who joins shows at once.
 *
 * Names go through the page's hidden names (useHiddenNames, 06/12): while
 * they are hidden, each participant shows their activity-wide number, the
 * email column goes, and the name column orders by number. The tab's label
 * carries the count (DashboardTabs `participantCount`).
 */
export default function ParticipantsTab({ store }) {
  const { t, locale } = useTranslation();
  const state = useActivitySnapshot(store);
  const { namesHidden, numbers } = useHiddenNames();
  const [sort, setSort] = useState({ field: PARTICIPANT_SORT_FIELDS.NAME, reverse: false });
  const users = selectParticipants(state);

  const rows = useMemo(() => sortParticipantRows(
    participantRows(users, { namesHidden, numbers, translate: t }),
    { ...sort, namesHidden, locale: locale?.replace('_', '-') }
  ), [users, namesHidden, numbers, t, sort, locale]);

  const sortBy = (field) => setSort((current) => (
    current.field === field ? { field, reverse: !current.reverse } : { field, reverse: false }
  ));

  if (rows.length === 0) {
    return <p className="text-body-secondary dashboard-participants-tab">{t('dashboard_participants_empty')}</p>;
  }

  return (
    <div className="table-responsive dashboard-participants-tab">
      <table className="table table-striped table-sm align-middle dashboard-participants-table">
        <thead>
          <tr>
            <SortableHeader
              field={PARTICIPANT_SORT_FIELDS.NAME}
              label={t('name_column_header')}
              sort={sort}
              onSort={sortBy}
            />
            {!namesHidden && <th scope="col">{t('email_column_header')}</th>}
            <SortableHeader
              field={PARTICIPANT_SORT_FIELDS.ROLE}
              label={t('role_column_header')}
              sort={sort}
              onSort={sortBy}
            />
            <th scope="col">{t('device_column_header')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((user) => {
            const roleKey = participantRoleKey(user.role);
            return (
              <tr key={user.id}>
                <td>{user.name}</td>
                {!namesHidden && <td>{user.mail}</td>}
                <td>{roleKey ? t(roleKey) : user.role}</td>
                <td>{user.device}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
