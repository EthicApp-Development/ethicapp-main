import { useMemo } from 'react';
import { activityDesignTitle } from '../../activities/model/activitiesTable.js';
import { createActivityDateFormatter } from '../../activities/model/activityDates.js';
import { activityTitleParts } from '../../activities/model/activityTitle.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { casePageTarget } from '../../cases/caseLinks.js';
import { targetHref } from '../../designs/designLinks.js';
import { reactHref } from '../../shell/navigation.js';
import { caseLabel } from './railData.js';
import RailCard from './RailCard.jsx';

function LaunchDate({ time }) {
  const { t, locale } = useTranslation();
  const dates = useMemo(() => createActivityDateFormatter({ uiLanguage: locale }), [locale]);
  const label = dates.label(time, { withTime: true });
  const text = label?.key ? t(label.key, label.params) : label?.text ?? '—';

  return (
    <time className="activity-item-launch-date" dateTime={time ?? undefined} title={dates.full(time) || undefined}>
      {text}
    </time>
  );
}

/**
 * "Activity" (#1528, epic #1502), collapsed until opened: the activity's
 * description, links to its design and its case, and its launch date, as
 * the AngularJS activity-description card. The design is the descriptor's
 * (`designId`, `designTitle`); the case is the design's (`designCase`, from
 * GET /designs/:id/case), null while it loads or without one.
 */
export default function ActivityCard({ descriptor, designCase, open, onToggle }) {
  const { t } = useTranslation();

  if (!descriptor) {
    return null;
  }

  const { description } = activityTitleParts(descriptor);
  const designTitle = activityDesignTitle(descriptor);
  const designId = Number(descriptor.designId) > 0 ? Number(descriptor.designId) : null;

  return (
    <RailCard
      className="dashboard-activity-card"
      title={t('dashboard_activity_card_title')}
      collapsible
      open={open}
      onToggle={onToggle}
      summary={t('dashboard_activity_card_summary')}
    >
      <div className="activity-card-details">
        {description && (
          <p>
            <strong>{`${t('description')}:`}</strong>
            {` ${description}`}
          </p>
        )}
        {designTitle && (
          <p>
            <strong>
              <i className="fa-solid fa-paint-brush" aria-hidden="true" />
              {` ${t('design_used_colon')}`}
            </strong>
            {' '}
            {designId ? <a href={reactHref(`/designs/${designId}`)}>{designTitle}</a> : designTitle}
          </p>
        )}
        {designCase && (
          <p>
            <strong>
              <i className="fa-solid fa-book" aria-hidden="true" />
              {` ${t('design_associated_case_label')}:`}
            </strong>
            {' '}
            <a href={targetHref(casePageTarget(designCase.id))}>{caseLabel(designCase)}</a>
          </p>
        )}
        <p>
          <strong>
            <i className="fa-solid fa-calendar-alt" aria-hidden="true" />
            {` ${t('launch_date_colon')}`}
          </strong>
          {' '}
          <LaunchDate time={descriptor.time} />
        </p>
      </div>
    </RailCard>
  );
}
