import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * An item whose type the panel cannot show yet (#1531), the port of
 * item-detail-unavailable.template.html: a note instead of its answers.
 */
export default function UnavailableItemDetail() {
  const { t } = useTranslation();
  return <p className="text-body-secondary dashboard-item-unavailable">{t('dashboard_item_type_unavailable')}</p>;
}
