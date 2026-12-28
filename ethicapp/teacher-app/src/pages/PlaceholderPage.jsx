import { useLocation } from 'react-router';
import { useTranslation } from '../i18n/useTranslation.js';

// A placeholder until the shell (#1511) and the first ported routes arrive.
export default function PlaceholderPage() {
  const location = useLocation();
  const { t } = useTranslation();

  return (
    <main className="container py-5">
      <img
        src="/images/logos/ethicapp-logo.svg"
        alt="EthicApp"
        className="teacher-app-logo mb-4"
      />
      <h1 className="h3">EthicApp</h1>
      <p className="text-body-secondary">
        {t('teacher_app_placeholder_preview')} {t('teacher_app_placeholder_route')} <code>{location.pathname}</code>
      </p>
      <a className="btn btn-outline-primary btn-sm" href="/home">
        {t('teacher_app_placeholder_back')}
      </a>
    </main>
  );
}
