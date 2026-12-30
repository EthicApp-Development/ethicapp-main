import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * A takeout section's notice, `{ tone, key }` with tone "danger" or
 * "warning": a refused request or upload. `params` fill the message's
 * placeholders (the size limit).
 */
export default function TakeoutNotice({ notice, params, className = '', role }) {
  const { t } = useTranslation();
  if (!notice) {
    return null;
  }
  const tone = notice.tone === 'danger' ? 'alert-danger' : 'alert-warning';
  return (
    <div className={`alert ${tone} ${className}`.trim()} role={role}>
      {t(notice.key, params)}
    </div>
  );
}
