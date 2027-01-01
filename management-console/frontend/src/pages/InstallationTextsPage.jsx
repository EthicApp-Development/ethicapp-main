import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Spinner } from 'react-bootstrap';

import { useI18n } from '../app/i18n.js';
import { fetchInstallationTexts } from '../api/installationTextsApi.js';
import DocumentListTable from '../components/installation-texts/DocumentListTable.jsx';

// The list's state once GET /api/texts answers.
async function readDocuments() {
  try {
    return { loading: false, failed: false, documents: await fetchInstallationTexts() };
  } catch {
    return { loading: false, failed: true, documents: [] };
  }
}

// The installation's legal and informational texts (epic #1245, #1249):
// each document and locale with the text users see now.
function InstallationTextsPage() {
  const { t } = useI18n();
  // Loading from the start: the page reads the list as it opens.
  const [state, setState] = useState({ loading: true, failed: false, documents: [] });

  useEffect(() => {
    let active = true;
    readDocuments().then((next) => {
      if (active) {
        setState(next);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const retry = useCallback(async () => {
    setState((current) => ({ ...current, loading: true, failed: false }));
    setState(await readDocuments());
  }, []);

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
          <Button variant="outline-danger" size="sm" onClick={retry}>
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
