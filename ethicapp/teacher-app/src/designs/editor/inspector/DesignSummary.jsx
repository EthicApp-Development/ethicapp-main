import { plannedDesignDurationText } from '@ethicapp/teacher-helpers/phase-duration.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { itemTypeLabel } from '../items/itemTypeLabels.js';
import { designSummary } from '../phaseFacts.js';

/**
 * The design's summary in the inspector while "Datos del diseño" is
 * selected (#1555, frame H, note 3): its phases by mode, its questions by
 * type, the planned duration and the AI services it uses.
 */
export default function DesignSummary({ document }) {
  const { t } = useTranslation();
  const summary = designSummary(document);
  const planned = plannedDesignDurationText(document.phases);

  return (
    <dl className="design-editor-summary">
      <dt>{t('design_editor_summary_phases')}</dt>
      <dd>
        {t('design_editor_summary_phase_counts', {
          total: summary.phaseCount,
          individual: summary.individualCount,
          team: summary.teamCount
        })}
      </dd>
      <dt>{t('design_editor_summary_questions')}</dt>
      <dd>
        {summary.itemTypes.length === 0 ? t('design_editor_summary_none') : (
          <ul className="list-unstyled mb-0">
            {summary.itemTypes.map(({ type, count }) => (
              <li key={type}>
                <span className="design-editor-type-tag">
                  <i className={`${itemTypeLabel(type).icon} me-1`} aria-hidden="true" />
                  {t(itemTypeLabel(type).labelKey)}
                </span>
                {` × ${count}`}
              </li>
            ))}
          </ul>
        )}
      </dd>
      <dt>{t('design_planned_duration_label')}</dt>
      <dd>{planned ? t(planned.key, planned.values) : t('design_editor_summary_none')}</dd>
      <dt>{t('design_editor_summary_services')}</dt>
      <dd>
        {summary.services.length === 0 ? t('design_editor_summary_none') : (
          <ul className="list-unstyled mb-0">
            {summary.services.map(({ serviceId, phaseNumbers }) => (
              <li key={serviceId}>
                {t('design_editor_summary_service_line', { service: serviceId, phases: phaseNumbers.join(', ') })}
              </li>
            ))}
          </ul>
        )}
      </dd>
    </dl>
  );
}
