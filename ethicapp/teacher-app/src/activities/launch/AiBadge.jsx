import { useTranslation } from '../../i18n/useTranslation.js';

/** The "AI" chip of a design that uses AI services, with its full name for screen readers. */
export default function AiBadge({ as: Tag = 'span' }) {
  const { t } = useTranslation();

  return (
    <Tag className="launch-design-chip launch-design-chip-ai" title={t('launch_wizard_ai_badge_title')}>
      <span aria-hidden="true">{t('launch_wizard_ai_badge')}</span>
      <span className="visually-hidden">{t('launch_wizard_ai_badge_title')}</span>
    </Tag>
  );
}
