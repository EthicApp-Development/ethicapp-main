import { useLocation } from 'react-router';

// A placeholder until the shell (#1511) and the first ported routes arrive.
// Its text is not translated yet: i18n comes with #1509.
export default function PlaceholderPage() {
  const location = useLocation();

  return (
    <main className="container py-5">
      <img
        src="/images/logos/ethicapp-logo.svg"
        alt="EthicApp"
        className="teacher-app-logo mb-4"
      />
      <h1 className="h3">EthicApp</h1>
      <p className="text-body-secondary">
        Teacher app preview. Route: <code>{location.pathname}</code>
      </p>
      <a className="btn btn-outline-primary btn-sm" href="/home">
        Back to EthicApp
      </a>
    </main>
  );
}
