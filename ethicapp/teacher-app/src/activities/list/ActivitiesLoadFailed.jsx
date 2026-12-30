import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * What the Activities page (#1579) and the home (#1584) show when GET
 * /activities fails, with a retry. The AngularJS catalog answered an empty
 * list instead, and the pages then showed the empty page.
 *
 * - `onRetry()`: loads the activities again.
 */
export default function ActivitiesLoadFailed({ onRetry }) {
  const { t } = useTranslation();

  return (
    <div className="alert alert-danger activities-load-failed" role="alert">
      <span>{t('activities_load_failed')}</span>
      <button type="button" className="btn btn-outline-danger btn-sm" onClick={onRetry}>
        {t('activities_load_retry')}
      </button>
    </div>
  );
}
