import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * What a slot of the dashboard shows until its part is ported (#1527): the
 * rail (05/12), the response table (06/12) and the Caso, Diseño and
 * Participantes tabs (07/12). `children`, when given, is shown instead of
 * the generic text.
 */
export default function DashboardSlotPlaceholder({ children = null }) {
  const { t } = useTranslation();

  return (
    <div className="activity-dashboard-placeholder" data-testid="dashboard-slot-placeholder">
      {children ?? t('dashboard_slot_pending')}
    </div>
  );
}
