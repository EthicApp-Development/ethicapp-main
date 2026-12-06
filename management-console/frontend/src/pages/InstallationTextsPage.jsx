import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Spinner } from 'react-bootstrap';

import { useI18n } from '../app/providers.jsx';
import { fetchInstallationTexts } from '../api/installationTextsApi.js';
import DocumentListTable from '../components/installation-texts/DocumentListTable.jsx';

// The installation's legal and informational texts (epic #1245, #1249):
// each document and locale with the text users see now.
function InstallationTextsPage() {
  const { t } = useI18n();
  const [state, setState] = useState({ loading: true, failed: false, documents: [] });

  const load = useCallback(async () => {
    setState((current) => ({ ...current, loading: true, failed: false }));
    try {
      setState({ loading: false, failed: false, documents: await fetchInstallationTexts() });
    } catch {
      setState({ loading: false, failed: true, documents: [] });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <InstallationTextsHeader />

      {state.loading ? (
        <div className="d-flex align-items-center gap-2" role="status">
          <Spinner size="sm" />
          <span>{t('pages.installationTexts.list.loading')}</span>
        </div>
      ) : null}

      {!state.loading && state.failed ? (
        <Alert variant="danger" className="d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span>{t('pages.installationTexts.list.loadError')}</span>
          <Button variant="outline-danger" size="sm" onClick={load}>
            {t('pages.installationTexts.list.retry')}
          </Button>
        </Alert>
      ) : null}

      {!state.loading && !state.failed ? <DocumentListTable documents={state.documents} /> : null}
    </>
  );
}

export function InstallationTextsHeader() {
  const { t } = useI18n();

  return (
    <Card className="mb-4">
      <Card.Body>
        <Card.Title className="d-flex align-items-center gap-2">
          <i className="fa-solid fa-file-contract text-primary" aria-hidden="true" />
          <h1 className="h5 mb-0">{t('pages.installationTexts.heading')}</h1>
        </Card.Title>
        <Card.Text className="mb-0">{t('pages.installationTexts.description')}</Card.Text>
      </Card.Body>
    </Card>
  );
}

export default InstallationTextsPage;
