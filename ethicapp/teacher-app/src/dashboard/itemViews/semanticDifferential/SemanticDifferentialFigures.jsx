import { useTranslation } from '../../../i18n/useTranslation.js';
import { figure } from '../figures.js';

/**
 * The line under a semantic differential's distribution: "x̄ 3.33 DE 1.60
 * CV 0.49 21 justificaciones", to two decimals as the table's group rows.
 * @param {{ statistics: object }} props
 */
export default function SemanticDifferentialFigures({ statistics }) {
  const { t } = useTranslation();
  const { mean, standardDeviation, coefficientOfVariation, justifiedCount } = statistics;

  return (
    <p className="item-panel-footer item-sd-figures small mb-0">
      <span>
        <abbr title={t('average_label')}>x̄</abbr> <strong>{figure(mean)}</strong>
      </span>
      <span>
        <abbr title={t('dashboard_sd_sd_label')}>{t('dashboard_sd_sd_short')}</abbr> <strong>{figure(standardDeviation)}</strong>
      </span>
      <span>
        <abbr title={t('coefficient_of_variation_label')}>CV</abbr> <strong>{figure(coefficientOfVariation)}</strong>
      </span>
      <span>
        {t(justifiedCount === 1 ? 'dashboard_sd_justifications_one' : 'dashboard_sd_justifications_other', { count: justifiedCount })}
      </span>
    </p>
  );
}
