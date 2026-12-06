import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { acceptText, fetchTextAcceptance, logout } from '../api/authApi';
import { useI18n } from '../app/i18n-context';
import AuthLayout from '../components/auth/AuthLayout';
import TextAcceptanceDocument from '../components/auth/TextAcceptanceDocument';
import { useInstitutionMetadata } from '../hooks/useInstitutionMetadata';
import { acceptanceVariant } from '../utils/textAcceptance';

const DECLINED_PATH = '/auth/login?notice=texts_declined';

// Where the redirect of a completed step may go: a path of this site.
function isSitePath(path) {
  return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//');
}

// The acceptance step of a sign-in (epic #1245, #1250). auth-backend sends a
// sign-in here when the account has a legal text to accept; the session is
// established only once every text is accepted, and declining signs out.
// The texts come from the step itself: when they cannot be loaded, the page
// says so and offers to try again, and never shows another text in their
// place.
function AcceptTextsPage() {
  const { locale, t } = useI18n();
  const institutionMetadata = useInstitutionMetadata();
  // loading | ready | loadError | expired | leaving
  const [status, setStatus] = useState('loading');
  const [step, setStep] = useState(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const leave = useCallback((path) => {
    setStatus('leaving');
    window.location.assign(path);
  }, []);

  const handleResult = useCallback((result) => {
    if (result?.completed === true) {
      leave(isSitePath(result.redirectTo) ? result.redirectTo : '/auth/login');
      return;
    }
    setStep((current) => ({ ...current, documents: result.documents }));
    setStatus('ready');
  }, [leave]);

  const handleFailure = useCallback((failure, fallbackMessage) => {
    const response = failure?.response;
    if (response?.status === 401) {
      setStatus('expired');
      return;
    }
    if (response?.status === 409 && Array.isArray(response.data?.documents)) {
      setStep((current) => ({ ...current, documents: response.data.documents }));
      setError(t('acceptTexts.textChanged'));
      setStatus('ready');
      return;
    }
    setError(fallbackMessage);
  }, [t]);

  useEffect(() => {
    let ignore = false;

    fetchTextAcceptance()
      .then(async (data) => {
        if (ignore) {
          return;
        }
        if (!Array.isArray(data?.documents)) {
          setStatus('loadError');
          return;
        }
        if (data.documents.length === 0) {
          // Accepted meanwhile (another tab): complete the sign-in.
          handleResult(await acceptText());
          return;
        }
        setStep(data);
        setTotal(data.documents.length);
        setStatus('ready');
      })
      .catch((failure) => {
        if (ignore) {
          return;
        }
        setStatus(failure?.response?.status === 401 ? 'expired' : 'loadError');
      });

    return () => {
      ignore = true;
    };
  }, [handleResult, loadAttempt]);

  async function handleAccept(document) {
    setIsSubmitting(true);
    setError('');
    try {
      handleResult(await acceptText({
        document_key: document.documentKey,
        locale: document.locale,
        version_id: document.id,
        source: document.source,
        bundled_revision: document.source === 'bundled' ? document.bundledRevision : null,
        bundled_sha256: document.source === 'bundled' ? document.bundledSha256 : null
      }));
    } catch (failure) {
      handleFailure(failure, t('acceptTexts.acceptError'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDecline() {
    setIsSubmitting(true);
    try {
      await logout();
    } catch {
      // The session is ended at the next sign-in anyway; the step expires.
    }
    leave(DECLINED_PATH);
  }

  const document = status === 'ready' ? step?.documents?.[0] : null;
  const variant = document ? acceptanceVariant(document, step) : null;
  let title = t('acceptTexts.pageTitle');
  if (variant === 'updated') {
    title = t(`acceptTexts.documents.${document.documentKey}.updatedTitle`);
  } else if (variant) {
    title = t(`acceptTexts.${variant}Title`);
  }
  const remaining = step?.documents?.length ?? 0;
  const stepLabel = total > 1 && remaining > 0
    ? t('acceptTexts.step', { current: Math.min(total - remaining + 1, total), total })
    : '';

  return (
    <AuthLayout title={title} wide>
      {status === 'loading' || status === 'leaving' ? (
        <div className="auth-session-check" role="status">
          <span className="spinner-border text-secondary" aria-hidden="true" />
          <span className="visually-hidden">{t('acceptTexts.loading')}</span>
        </div>
      ) : null}

      {status === 'loadError' ? (
        <div className="text-acceptance">
          <div className="alert alert-danger auth-alert" role="alert">{t('acceptTexts.loadError')}</div>
          <div className="text-acceptance-actions">
            <button
              type="button"
              className="btn btn-primary btn-lg auth-btn-block"
              onClick={() => {
                setStatus('loading');
                setLoadAttempt((attempt) => attempt + 1);
              }}
            >
              {t('acceptTexts.retry')}
            </button>
            <button type="button" className="btn btn-outline-primary btn-lg auth-btn-block" onClick={handleDecline}>
              {t('acceptTexts.decline')}
            </button>
          </div>
        </div>
      ) : null}

      {status === 'expired' ? (
        <div className="text-acceptance">
          <div className="alert alert-warning auth-alert" role="alert">{t('acceptTexts.expired')}</div>
          <Link className="btn btn-primary btn-lg auth-btn-block" to="/login">{t('acceptTexts.backToLogin')}</Link>
        </div>
      ) : null}

      {document ? (
        <TextAcceptanceDocument
          // A new text, or a new version of it, starts unticked.
          key={`${document.documentKey}/${document.id}/${document.source}/${locale}`}
          document={document}
          variant={variant}
          institutionMetadata={institutionMetadata}
          stepLabel={stepLabel}
          isSubmitting={isSubmitting}
          error={error}
          onAccept={() => handleAccept(document)}
          onDecline={handleDecline}
        />
      ) : null}
    </AuthLayout>
  );
}

export default AcceptTextsPage;
