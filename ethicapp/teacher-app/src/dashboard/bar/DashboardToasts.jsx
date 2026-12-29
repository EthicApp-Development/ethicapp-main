import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * The toasts of useDashboardToasts, fixed under the activity bar over the
 * content (#1527). The container is always there, so a polite screen reader
 * hears each toast as it arrives; an error is an alert.
 */
export default function DashboardToasts({ toasts, onDismiss }) {
  const { t } = useTranslation();

  return (
    <div className="activity-dashboard-toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`alert alert-${toast.type} alert-dismissible shadow-sm mb-2`}
          role={toast.type === 'danger' ? 'alert' : undefined}
        >
          {t(toast.messageKey, toast.params)}
          <button
            type="button"
            className="btn-close"
            aria-label={t('dashboard_last_phase_deadline_dismiss')}
            onClick={() => onDismiss(toast.id)}
          />
        </div>
      ))}
    </div>
  );
}
