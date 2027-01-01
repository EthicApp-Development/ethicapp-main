import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Spinner } from 'react-bootstrap';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';

import { useI18n } from '../app/i18n.js';
import {
  fetchInstallationText,
  fetchInstallationTextAcceptances,
  publishInstallationText
} from '../api/installationTextsApi.js';
import SensitiveActionConfirmModal from '../components/common/SensitiveActionConfirmModal.jsx';
import { useSensitiveActionConfirmation } from '../components/common/useSensitiveActionConfirmation.js';
import PublishReviewView from '../components/installation-texts/PublishReviewView.jsx';
import TextEditorView from '../components/installation-texts/TextEditorView.jsx';
import TextPageHeader from '../components/installation-texts/TextPageHeader.jsx';
import {
  currentInstallationText,
  documentLabelKey,
  editorState,
  historyPath,
  installationTextErrorKey,
  isAskedAtSignIn,
  isKnownText,
  localeLabelKey
} from '../components/installation-texts/installationTexts.js';
import { useBundledText } from '../components/installation-texts/useBundledText.js';

const EDIT = 'edit';
const REVIEW = 'review';

// Edit, preview and publish one installation text (#1249). The editor
// starts from the current installation text, the bundled text when that
// applies, or a version the history handed over ("use as draft", in the
// location state). Reviewing and publishing are a second step of the same
// page, so the draft survives going back and forth.
function InstallationTextEditor({ documentKey, locale }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const bundled = useBundledText(documentKey, locale);
  const { requestConfirmation, modalProps } = useSensitiveActionConfirmation();
  const [loadState, setLoadState] = useState({ loading: true, failed: false, document: null });
  const [draft, setDraft] = useState(null);
  const [bundledNotice, setBundledNotice] = useState('');
  const [step, setStep] = useState(EDIT);
  const [changeReason, setChangeReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState('');
  // How many accounts the publication asks to accept it (#1250); null while
  // unknown, and the confirmation then says every account must.
  const [accountsAsked, setAccountsAsked] = useState(null);
  // Unticked, the version is a minor change and asks nobody (#1250).
  const [requiresAcceptance, setRequiresAcceptance] = useState(true);

  const handedDraft = typeof location.state?.draft === 'string' ? location.state.draft : null;

  // The page's state once GET /api/texts/:documentKey/:locale answers.
  const readDocument = useCallback(async () => {
    try {
      return { loading: false, failed: false, document: await fetchInstallationText(documentKey, locale) };
    } catch {
      return { loading: false, failed: true, document: null };
    }
  }, [documentKey, locale]);

  // A retry shows loading meanwhile.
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
    return () => {
      active = false;
    };
  }, [readDocument]);

  useEffect(() => {
    if (!isAskedAtSignIn(documentKey)) {
      return undefined;
    }
    let active = true;
    fetchInstallationTextAcceptances(documentKey, locale)
      .then((figures) => {
        if (active) {
          setAccountsAsked(Number.isInteger(figures?.accountsAsked) ? figures.accountsAsked : null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [documentKey, locale]);

  const { document } = loadState;
  const current = currentInstallationText(document);
  const bundledReady = bundled.status === 'ready';
  let baseline = null;
  if (current) {
    baseline = current.content;
  } else if (bundledReady) {
    baseline = bundled.text;
  } else if (bundled.status === 'failed') {
    baseline = '';
  }

  // The first draft, once what it starts from is known: set while rendering,
  // so the editor never shows without it. It is set once; the condition is
  // false from then on.
  if (draft === null && document) {
    if (handedDraft !== null) {
      setDraft(handedDraft);
    } else if (baseline !== null) {
      setDraft(baseline);
      if (!current && bundledReady) {
        setBundledNotice(bundled.valuesUnavailable ? 'valuesUnavailable' : 'loaded');
      }
    }
  }

  const dirty = draft !== null && baseline !== null && draft !== baseline;

  // Warn before the tab is closed or reloaded with unpublished changes.
  useEffect(() => {
    if (!dirty) {
      return undefined;
    }
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const documentName = t(documentLabelKey(documentKey, 'name'));

  if (loadState.failed) {
    return (
      <>
        <TextPageHeader documentKey={documentKey} locale={locale} title={documentName} />
        <Alert variant="danger" className="d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span>{t('pages.installationTexts.editor.loadError')}</span>
          <Button variant="outline-danger" size="sm" onClick={load}>{t('pages.installationTexts.list.retry')}</Button>
        </Alert>
      </>
    );
  }

  if (!document || draft === null) {
    return (
      <>
        <TextPageHeader documentKey={documentKey} locale={locale} title={documentName} />
        <div className="d-flex align-items-center gap-2" role="status">
          <Spinner size="sm" />
          <span>{t('pages.installationTexts.editor.loading')}</span>
        </div>
      </>
    );
  }

  const state = editorState({ draft, baseline: baseline ?? draft, currentContent: current?.content ?? null });
  const nextVersion = document.currentVersion + 1;

  function changeDraft(value) {
    setDraft(value);
    setErrorKey('');
  }

  function loadBundled() {
    if (!bundledReady) {
      return;
    }
    changeDraft(bundled.text);
    setBundledNotice(bundled.valuesUnavailable ? 'valuesUnavailable' : 'loaded');
  }

  function discard() {
    changeDraft(baseline ?? '');
    setBundledNotice('');
  }

  function cancel() {
    if (state.dirty && !window.confirm(t('pages.installationTexts.editor.discardConfirm'))) {
      return;
    }
    navigate('/texts');
  }

  async function publish() {
    const expectedVersion = document.currentVersion;
    setBusy(true);
    setErrorKey('');

    try {
      const outcome = await requestConfirmation({
        title: t('pages.installationTexts.publish.stepUpTitle', { version: nextVersion, document: documentName }),
        description: t('pages.installationTexts.publish.stepUpDescription', {
          document: documentName,
          locale: t(localeLabelKey(locale))
        }),
        confirmLabel: t('pages.installationTexts.publish.confirm', { version: nextVersion }),
        action: (stepUp) => publishInstallationText(
          {
            documentKey,
            locale,
            content: draft,
            changeReason: changeReason.trim(),
            expectedVersion,
            // Only the documents asked for at sign-in offer the choice.
            requiresAcceptance: isAskedAtSignIn(documentKey) ? requiresAcceptance : true
          },
          stepUp
        )
      });

      if (outcome.confirmed) {
        navigate(historyPath(documentKey, locale), {
          state: { notice: 'published', version: outcome.result.version }
        });
      }
    } catch (error) {
      if (error?.code === 'SESSION_EXPIRED') {
        return;
      }
      if (error?.code === 'VERSION_CONFLICT') {
        // The draft stays; the page now starts from the version published
        // in the meantime.
        await load();
        setStep(EDIT);
      }
      setErrorKey(installationTextErrorKey(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TextPageHeader documentKey={documentKey} locale={locale} title={documentName}>
        {current ? (
          <Badge bg="success-subtle" text="success-emphasis" pill>
            {t('pages.installationTexts.editor.publishedVersion', { version: current.version })}
          </Badge>
        ) : (
          <Badge bg="secondary-subtle" text="secondary-emphasis" pill>
            {t('pages.installationTexts.list.bundled')}
          </Badge>
        )}
        {state.dirty ? (
          <Badge bg="warning-subtle" text="warning-emphasis" pill data-testid="installation-text-dirty">
            {t('pages.installationTexts.editor.unsaved')}
          </Badge>
        ) : null}
      </TextPageHeader>

      {errorKey ? (
        <Alert variant="danger" dismissible onClose={() => setErrorKey('')} data-testid="installation-text-error">
          {t(errorKey)}
        </Alert>
      ) : null}

      {step === EDIT ? (
        <TextEditorView
          documentKey={documentKey}
          draft={draft}
          state={state}
          bundledNotice={bundledNotice}
          bundledAvailable={bundledReady}
          onChange={changeDraft}
          onLoadBundled={loadBundled}
          onDiscard={discard}
          onCancel={cancel}
          onReview={() => {
            setErrorKey('');
            setStep(REVIEW);
          }}
        />
      ) : (
        <PublishReviewView
          documentKey={documentKey}
          locale={locale}
          draft={draft}
          nextVersion={nextVersion}
          current={current}
          previousText={current ? current.content : (bundledReady ? bundled.text : null)}
          changeReason={changeReason}
          accountsAsked={accountsAsked}
          requiresAcceptance={requiresAcceptance}
          onChangeRequiresAcceptance={setRequiresAcceptance}
          busy={busy}
          onChangeReason={setChangeReason}
          onBack={() => setStep(EDIT)}
          onPublish={publish}
        />
      )}

      <SensitiveActionConfirmModal {...modalProps} />
    </>
  );
}

function InstallationTextEditorPage() {
  const { documentKey, locale } = useParams();

  if (!isKnownText(documentKey, locale)) {
    return <Navigate to="/texts" replace />;
  }

  // A new key starts a fresh editor for another document.
  return <InstallationTextEditor key={`${documentKey}:${locale}`} documentKey={documentKey} locale={locale} />;
}

export default InstallationTextEditorPage;
