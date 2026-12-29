import { useTranslation } from '../../../i18n/useTranslation.js';

/** FallbackAnswers' numbers as a plain table ("▦"). */
export default function FallbackAnswersTable({ statistics }) {
  const { t } = useTranslation();

  return (
    <table className="table table-sm mb-0 item-panel-table">
      <thead>
        <tr>
          <th scope="col">{t('dashboard_item_table_answered')}</th>
          <th scope="col">{t('dashboard_item_table_participants')}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>{statistics.count}</td>
          <td>{statistics.participants}</td>
        </tr>
      </tbody>
    </table>
  );
}
