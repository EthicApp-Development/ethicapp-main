import { useLocation } from 'react-router';
import { useTranslation } from '../i18n/useTranslation.js';

// The React area's content until the first route is ported, inside the
// teacher shell (#1511), which holds the page's <main>.
export default function PlaceholderPage() {
  const location = useLocation();
  const { t } = useTranslation();

  return (
    <div className="container py-4">
      <h1 className="h3">EthicApp</h1>
      <p className="text-body-secondary">
        {t('teacher_app_placeholder_preview')} {t('teacher_app_placeholder_route')} <code>{location.pathname}</code>
      </p>
      <a className="btn btn-outline-primary btn-sm" href="/home">
        {t('teacher_app_placeholder_back')}
      </a>
    </div>
  );
}
