import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Form, Spinner } from 'react-bootstrap';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';

import { useI18n } from '../app/i18n.js';
import {
  fetchInstallationText,
  fetchInstallationTextAcceptances,
  resetInstallationText
} from '../api/installationTextsApi.js';
import SensitiveActionConfirmModal from '../components/common/SensitiveActionConfirmModal.jsx';
import { useSensitiveActionConfirmation } from '../components/common/useSensitiveActionConfirmation.js';
import TextPageHeader from '../components/installation-texts/TextPageHeader.jsx';
import VersionHistoryTable from '../components/installation-texts/VersionHistoryTable.jsx';
import VersionPreviewModal from '../components/installation-texts/VersionPreviewModal.jsx';
import {
  documentLabelKey,
  editorPath,
  installationTextErrorKey,
  isAskedAtSignIn,
  isKnownText,
  localeLabelKey,
  resetTextKeys
} from '../components/installation-texts/installationTexts.js';
import { useBundledText } from '../components/installation-texts/useBundledText.js';

// The versions of one installation text (#1249), "use as draft", and the
// return to the bundled text.
function InstallationTextHistory({ documentKey, locale }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const bundled = useBundledText(documentKey, locale);
  const { requestConfirmation, modalProps } = useSensitiveActionConfirmation();
  const [loadState, setLoadState] = useState({ loading: true, failed: false, document: null });
  const [notice, setNotice] = useState(location.state?.notice ? location.state : null);
  const [errorKey, setErrorKey] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  // Who accepted each version (#1250); null while unknown, and the column
  // then shows '—'.
  const [figures, setFigures] = useState(null);
  // Unticked, the return to the bundled text is a minor change (#1250).
  const [resetRequiresAcceptance, setResetRequiresAcceptance] = useState(true);
  const asked = isAskedAtSignIn(documentKey);

  // Who accepted each version, or null when that cannot be read.
  const readFigures = useCallback(async () => {
    try {
      return await fetchInstallationTextAcceptances(documentKey, locale);
    } catch {
      return null;
    }
  }, [documentKey, locale]);

  const loadFigures = useCallback(async () => {
    setFigures(await readFigures());
  }, [readFigures]);

  // The page's state once GET /api/texts/:documentKey/:locale answers.
  const readDocument = useCallback(async () => {
    try {
      return { loading: false, failed: false, document: await fetchInstallationText(documentKey, locale) };
    } catch {
      return { loading: false, failed: true, document: null };
    }
  }, [documentKey, locale]);

  // A retry, or a reload after a conflict, shows loading meanwhile.
  const load = useCallback(async () => {
    setLoadState((current) => ({ ...current, loading: true, failed: false }));
    setLoadState(await readDocument());
  }, [readDocument]);

  // The page opens loading (its first state) and reads the text once; the
  // page is keyed by document and locale, so another text is another page.
  useEffect(() => {
    let active = true;
    readDocument().then((next) => {
      if (active) {
        setLoadState(next);
      }
    });
    readFigures().then((next) => {
      if (active) {
        setFigures(next);
      }
    });
    return () => {
      active = false;
    };
  }, [readDocument, readFigures]);

  // The editor's notice is shown once: a reload does not repeat it.
  useEffect(() => {
    if (location.state?.notice) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);

  const documentName = t(documentLabelKey(documentKey, 'name'));
  const localeName = t(localeLabelKey(locale));
  const { document } = loadState;
  const resetKeys = resetTextKeys(documentKey, resetRequiresAcceptance);

  function editAsDraft(markdown) {
    navigate(editorPath(documentKey, locale), { state: { draft: markdown } });
  }

  async function resetToBundled() {
    const expectedVersion = document.currentVersion;
    setBusy(true);
    setErrorKey('');
    setNotice(null);

    try {
      const outcome = await requestConfirmation({
        title: t('pages.installationTexts.reset.stepUpTitle'),
        description: t('pages.installationTexts.reset.stepUpDescription', { document: documentName, locale: localeName }),
        details: [
          t(resetKeys.bundledShown),
          t('pages.installationTexts.reset.consequences.historyKept'),
          t('pages.installationTexts.reset.consequences.audit')
        ],
        confirmLabel: t('pages.installationTexts.reset.confirm'),
        confirmVariant: 'danger',
        action: (stepUp) => resetInstallationText(
          { documentKey, locale, expectedVersion, requiresAcceptance: asked ? resetRequiresAcceptance : true },
          stepUp
        )
      });

      if (outcome.confirmed) {
        setLoadState({ loading: false, failed: false, document: outcome.result.document });
        setNotice({ notice: 'reset', version: outcome.result.version });
        loadFigures();
      }
    } catch (error) {
      if (error?.code === 'SESSION_EXPIRED') {
        return;
      }
      if (['VERSION_CONFLICT', 'ALREADY_BUNDLED'].includes(error?.code)) {
        await load();
      }
      setErrorKey(error?.code === 'VERSION_CONFLICT'
        ? 'pages.installationTexts.errors.resetConflict'
        : installationTextErrorKey(error));
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <TextPageHeader documentKey={documentKey} locale={locale} title={t('pages.installationTexts.history.title')}>
      <Button as={Link} to={editorPath(documentKey, locale)}>{t('pages.installationTexts.history.edit')}</Button>
    </TextPageHeader>
  );

  if (loadState.failed) {
    return (
      <>
        {header}
        <Alert variant="danger" className="d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span>{t('pages.installationTexts.history.loadError')}</span>
          <Button variant="outline-danger" size="sm" onClick={load}>{t('pages.installationTexts.list.retry')}</Button>
        </Alert>
      </>
    );
  }

  if (!document) {
    return (
      <>
        {header}
        <div className="d-flex align-items-center gap-2" role="status">
          <Spinner size="sm" />
          <span>{t('pages.installationTexts.history.loading')}</span>
        </div>
      </>
    );
  }

  return (
    <>
      {header}

      {notice ? (
        <Alert variant="success" dismissible onClose={() => setNotice(null)} data-testid="installation-text-notice">
          {t(`pages.installationTexts.history.notices.${notice.notice}`, { version: notice.version })}
        </Alert>
      ) : null}
      {errorKey ? (
        <Alert variant="danger" dismissible onClose={() => setErrorKey('')} data-testid="installation-text-error">
          {t(errorKey)}
        </Alert>
      ) : null}

      {document.versions.length === 0 ? (
        <Card data-testid="installation-text-no-versions">
          <Card.Body>
            <h2 className="h6 fw-semibold">{t('pages.installationTexts.history.empty.title')}</h2>
            <p className="text-body-secondary mb-0">{t('pages.installationTexts.history.empty.body')}</p>
          </Card.Body>
        </Card>
      ) : (
        <VersionHistoryTable
          versions={document.versions}
          figures={figures}
          showAcceptanceMarks={asked}
          bundledAvailable={bundled.status === 'ready'}
          onView={(version) => setPreview({
            title: t('pages.installationTexts.history.previewTitle', { version: version.version }),
            markdown: version.content
          })}
          onUseAsDraft={(version) => editAsDraft(version.content)}
          onViewBundled={() => setPreview({ title: t('pages.installationTexts.history.bundledLabel'), markdown: bundled.text })}
          onUseBundledAsDraft={() => editAsDraft(bundled.text)}
        />
      )}

      {document.source === 'installation' ? (
        <Card data-testid="installation-text-reset">
          <Card.Body className="d-flex flex-wrap align-items-center justify-content-between gap-3">
            <div>
              <h2 className="h6 fw-semibold mb-1">{t('pages.installationTexts.reset.title')}</h2>
              <p className="small text-body-secondary mb-0">{t(resetKeys.description)}</p>
              {asked ? (
                <Form.Check
                  type="checkbox"
                  id="installation-text-reset-requires-acceptance"
                  className="small mt-2 mb-0"
                  checked={resetRequiresAcceptance}
                  disabled={busy}
                  onChange={(event) => setResetRequiresAcceptance(event.target.checked)}
                  label={t('pages.installationTexts.reset.requiresAcceptance')}
                  data-testid="installation-text-reset-requires-acceptance"
                />
              ) : null}
            </div>
            <Button variant="outline-danger" onClick={resetToBundled} disabled={busy}>
              {t('pages.installationTexts.reset.action')}
            </Button>
          </Card.Body>
        </Card>
      ) : null}

      <VersionPreviewModal preview={preview} onClose={() => setPreview(null)} />
      <SensitiveActionConfirmModal {...modalProps} />
    </>
  );
}

function InstallationTextHistoryPage() {
  const { documentKey, locale } = useParams();

  if (!isKnownText(documentKey, locale)) {
    return <Navigate to="/texts" replace />;
  }

  return <InstallationTextHistory key={`${documentKey}:${locale}`} documentKey={documentKey} locale={locale} />;
}

export default InstallationTextHistoryPage;
