import PropTypes from 'prop-types';
import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../../app/i18n-context';
import { loadBundledText } from '../../content/bundledTexts';
import { useLegalMarkdown } from '../../hooks/useLegalMarkdown';
import { formatPublicationDate } from '../../utils/publicationDate';
import { acceptanceText } from '../../utils/textAcceptance';
import MarkdownArticle from '../common/MarkdownArticle';

// Pages of this site where a document can be read on its own.
const DOCUMENT_PAGES = Object.freeze({ privacy: '/privacy' });

// One text the account must accept at sign-in (mockups 07 and 08 of
// docs/design/installation-texts/): what changed, the text, the checkbox,
// and the two ways out. The page decides what happens on either.
function TextAcceptanceDocument({
  document,
  variant,
  institutionMetadata,
  stepLabel = '',
  isSubmitting = false,
  error = '',
  onAccept,
  onDecline
}) {
  const { locale, t } = useI18n();
  const checkboxId = useId();
  const [accepted, setAccepted] = useState(false);
  const [bundled, setBundled] = useState({ key: null, markdown: null });
  const documentKeyPrefix = `acceptTexts.documents.${document.documentKey}`;
  const bundledKey = `${document.documentKey}/${document.locale}`;

  // The bundled file ships with this page; the installation's text came with
  // the step.
  useEffect(() => {
    if (document.source !== 'bundled') {
      return undefined;
    }
    let ignore = false;
    loadBundledText(document.documentKey, document.locale).then((markdown) => {
      if (!ignore) {
        setBundled({ key: bundledKey, markdown });
      }
    });
    return () => {
      ignore = true;
    };
  }, [bundledKey, document.documentKey, document.locale, document.source]);

  const bundledMarkdown = bundled.key === bundledKey ? bundled.markdown : null;
  const text = useMemo(() => acceptanceText(document, bundledMarkdown), [document, bundledMarkdown]);
  const markdown = useLegalMarkdown(text, institutionMetadata);
  const isTextShown = text.status !== 'loading';

  const intro = t(`${documentKeyPrefix}.${variant}Intro`);
  const previous = document.previousAcceptance;
  const previousDate = previous ? formatPublicationDate(previous.acceptedAt, locale) : '';
  let previousLine = '';
  if (previous && previousDate) {
    previousLine = previous.bundled
      ? t('acceptTexts.previousBundled', { date: previousDate })
      : t('acceptTexts.previousVersion', { version: previous.version, date: previousDate });
  }

  const publishedDate = formatPublicationDate(document.publishedAt, locale);
  const versionLine = document.source === 'installation' && publishedDate
    ? t('acceptTexts.versionLine', { version: document.version, date: publishedDate })
    : t('acceptTexts.bundledLine');
  const documentPage = DOCUMENT_PAGES[document.documentKey];
  const contact = institutionMetadata.privacyContact;

  function handleSubmit(event) {
    event.preventDefault();
    if (accepted && isTextShown) {
      onAccept();
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="text-acceptance">
      {stepLabel ? <p className="text-acceptance-step">{stepLabel}</p> : null}

      <p className="text-acceptance-intro">
        {intro}
        {previousLine ? ` ${previousLine}` : ''}
      </p>

      {error ? (
        <div className="alert alert-warning auth-alert" role="alert">{error}</div>
      ) : null}

      <section
        className="text-acceptance-box"
        aria-label={t(`${documentKeyPrefix}.name`)}
        // A scrollable region is reached with the keyboard too.
        tabIndex={0}
      >
        {isTextShown ? (
          <MarkdownArticle markdown={markdown} allowSitePaths={text.bundled} />
        ) : (
          <div className="auth-session-check" role="status">
            <span className="spinner-border spinner-border-sm text-secondary" aria-hidden="true" />
            <span className="visually-hidden">{t('acceptTexts.loading')}</span>
          </div>
        )}
      </section>

      <p className="text-acceptance-meta">
        {versionLine}
        {documentPage ? (
          <>
            {' · '}
            <Link to={documentPage} target="_blank" rel="noopener">
              {t('acceptTexts.openSeparately')}
            </Link>
          </>
        ) : null}
      </p>

      {document.changeReason ? (
        <div className="alert alert-primary text-acceptance-reason" role="note">
          <strong>{t('acceptTexts.changeReason')}</strong> {document.changeReason}
        </div>
      ) : null}

      <div className="form-check text-acceptance-check">
        <input
          className="form-check-input"
          type="checkbox"
          id={checkboxId}
          checked={accepted}
          onChange={(event) => setAccepted(event.target.checked)}
          disabled={isSubmitting}
        />
        <label className="form-check-label" htmlFor={checkboxId}>
          {t(`${documentKeyPrefix}.checkbox`)}
        </label>
      </div>

      <div className="text-acceptance-actions">
        <button
          type="submit"
          className="btn btn-primary btn-lg auth-btn-block"
          disabled={!accepted || !isTextShown || isSubmitting}
        >
          {isSubmitting ? (
            <span className="auth-spinner-gap">
              <span className="spinner-border spinner-border-sm" aria-hidden="true" />
              <span>{t('acceptTexts.accepting')}</span>
            </span>
          ) : t('acceptTexts.accept')}
        </button>
        <button
          type="button"
          className="btn btn-outline-primary btn-lg auth-btn-block"
          onClick={onDecline}
          disabled={isSubmitting}
        >
          {t('acceptTexts.decline')}
        </button>
      </div>

      <p className="text-acceptance-help">
        {t('acceptTexts.declineHelp')}
        {contact ? ` ${t('acceptTexts.contact', { contact })}` : ''}
      </p>
    </form>
  );
}

TextAcceptanceDocument.propTypes = {
  document: PropTypes.shape({
    documentKey: PropTypes.oneOf(['privacy', 'sign-up-notice']).isRequired,
    locale: PropTypes.string.isRequired,
    source: PropTypes.oneOf(['installation', 'bundled']).isRequired,
    content: PropTypes.string,
    id: PropTypes.number,
    version: PropTypes.number,
    publishedAt: PropTypes.string,
    changeReason: PropTypes.string,
    previousAcceptance: PropTypes.shape({
      version: PropTypes.number,
      bundled: PropTypes.bool,
      acceptedAt: PropTypes.string
    })
  }).isRequired,
  variant: PropTypes.oneOf(['updated', 'firstSignIn', 'required']).isRequired,
  institutionMetadata: PropTypes.shape({
    name: PropTypes.string,
    privacyContact: PropTypes.string,
    anonymizationDates: PropTypes.arrayOf(PropTypes.string),
    aiServices: PropTypes.bool
  }).isRequired,
  stepLabel: PropTypes.string,
  isSubmitting: PropTypes.bool,
  error: PropTypes.string,
  onAccept: PropTypes.func.isRequired,
  onDecline: PropTypes.func.isRequired
};

export default TextAcceptanceDocument;
