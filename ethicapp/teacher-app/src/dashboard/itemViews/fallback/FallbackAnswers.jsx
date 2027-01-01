import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * The panel of an item whose type has no view yet (registry.js
 * FALLBACK_ITEM_VIEW): how many participants answered it, out of the
 * phase's participants, as UNAVAILABLE_ITEM_VIEW describes it
 * (dashboardItemViews.js).
 * @param {{ statistics: { count: number, participants: number } }} props
 */
export default function FallbackAnswers({ statistics }) {
  const { t } = useTranslation();

  return (
    <div className="item-fallback">
      <p className="item-fallback-count mb-1">
        {t('dashboard_item_fallback_answered', { answered: statistics.count, participants: statistics.participants })}
      </p>
      <p className="small text-body-secondary mb-0">{t('dashboard_item_type_unavailable')}</p>
    </div>
  );
}
