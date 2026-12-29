import { useTranslation } from '../../../i18n/useTranslation.js';
import { highVariation } from './groupFigures.js';

/**
 * A group's mean and coefficient of variation, "A: 3.00 CV: 0.33" as the
 * table's summary row writes them; a coefficient over 0.5 is marked with
 * "▲" and the danger colour. "Sin respuestas" before any member answers.
 * @param {{ group: object }} props
 */
export default function GroupFiguresText({ group }) {
  const { t } = useTranslation();

  if (group.count === 0) {
    return <span className="text-body-secondary small">{t('dashboard_sd_group_no_answers')}</span>;
  }
  const high = highVariation(group);
  return (
    <span className="item-sd-group-figures text-nowrap">
      <span className="responses-figure">{`A: ${group.figures.average}`}</span>
      <span className={`badge ms-1 ${high ? 'text-bg-danger' : 'text-bg-success'}`}>
        {`CV: ${group.figures.cv}`}
        {high && (
          <>
            <span aria-hidden="true">{' ▲'}</span>
            <span className="visually-hidden">{` (${t('dashboard_sd_cv_high')})`}</span>
          </>
        )}
      </span>
    </span>
  );
}
