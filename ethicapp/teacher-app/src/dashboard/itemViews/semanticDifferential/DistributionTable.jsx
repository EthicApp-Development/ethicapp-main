import { useTranslation } from '../../../i18n/useTranslation.js';
import { figure } from '../figures.js';

/**
 * Distribution's numbers as a plain table ("▦"), for screen readers and for
 * copying: the participants at each point, with the poles at the ends, then
 * the mean, the standard deviation, the coefficient of variation and the
 * justifications.
 * @param {{ definition: object, statistics: object }} props
 */
export default function DistributionTable({ definition, statistics }) {
  const { t } = useTranslation();
  const { distribution } = statistics;
  const last = distribution.length - 1;

  const poleOf = (index) => {
    if (index === 0 && definition.leftPole) {
      return ` (${definition.leftPole})`;
    }
    return index === last && definition.rightPole ? ` (${definition.rightPole})` : '';
  };

  return (
    <table className="table table-sm mb-0 item-panel-table">
      <thead>
        <tr>
          <th scope="col">{t('dashboard_sd_table_value')}</th>
          <th scope="col">{t('dashboard_item_table_participants')}</th>
        </tr>
      </thead>
      <tbody>
        {distribution.map((point, index) => (
          <tr key={point.value}>
            <th scope="row" className="fw-normal">{`${point.value}${poleOf(index)}`}</th>
            <td>{point.count}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">{t('average_label')}</th>
          <td>{figure(statistics.mean)}</td>
        </tr>
        <tr>
          <th scope="row">{t('dashboard_sd_sd_label')}</th>
          <td>{figure(statistics.standardDeviation)}</td>
        </tr>
        <tr>
          <th scope="row">{t('coefficient_of_variation_label')}</th>
          <td>{figure(statistics.coefficientOfVariation)}</td>
        </tr>
        <tr>
          <th scope="row">{t('dashboard_sd_table_justifications')}</th>
          <td>{statistics.justifiedCount}</td>
        </tr>
      </tfoot>
    </table>
  );
}
