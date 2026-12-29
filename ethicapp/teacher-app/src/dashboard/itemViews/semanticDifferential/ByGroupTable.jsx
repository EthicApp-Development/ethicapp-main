import { useTranslation } from '../../../i18n/useTranslation.js';
import { groupName, highVariation } from './groupFigures.js';

/**
 * ByGroup's numbers as a plain table ("▦"): each group's members' values,
 * its mean and its coefficient of variation, as the table's summary rows
 * write them.
 * @param {{ statistics: object }} props
 */
export default function ByGroupTable({ statistics }) {
  const { t } = useTranslation();

  return (
    <table className="table table-sm mb-0 item-panel-table">
      <thead>
        <tr>
          <th scope="col">{t('group_column_header')}</th>
          <th scope="col">{t('dashboard_sd_table_values')}</th>
          <th scope="col"><abbr title={t('average_label')}>A</abbr></th>
          <th scope="col"><abbr title={t('coefficient_of_variation_label')}>CV</abbr></th>
        </tr>
      </thead>
      <tbody>
        {statistics.groups.map((group) => (
          <tr key={group.groupId ?? group.groupNumber}>
            <th scope="row" className="fw-normal">{groupName(t, group)}</th>
            <td>{group.values.map(({ value }) => value).sort((left, right) => left - right).join(', ') || '-'}</td>
            <td>{group.figures.average}</td>
            <td>
              {group.figures.cv}
              {highVariation(group) && (
                <>
                  <span aria-hidden="true">{' ▲'}</span>
                  <span className="visually-hidden">{` (${t('dashboard_sd_cv_high')})`}</span>
                </>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
