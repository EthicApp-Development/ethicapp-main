import PropTypes from 'prop-types';
import { useI18n } from '../../app/i18n-context';
import { useEffectiveText } from '../../hooks/useEffectiveText';
import MarkdownArticle from './MarkdownArticle';

function CookieNoticeOverlay({
  open,
  onAccept,
  privacyUrl = null,
  termsUrl = null,
  showCloseButton = false,
  onClose = null
}) {
  const { t } = useI18n();
  // Fetched only while the notice is shown. The bundled cookie notice has no
  // template directives, so it is rendered as is.
  const cookieNotice = useEffectiveText('cookie-notice', { enabled: open });

  if (!open) {
    return null;
  }

  function handleBackdropClick(event) {
    if (event.target !== event.currentTarget) {
      return;
    }

    if (showCloseButton && onClose) {
      onClose();
    }
  }

  return (
    <div
      className="cookie-notice-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cookie-notice-title"
      onClick={handleBackdropClick}
    >
      <div className="cookie-notice-overlay__backdrop" />

      <div className="cookie-notice-overlay__dialog card shadow-lg">
        <div className="card-body p-4 p-md-5">
          <div className="d-flex justify-content-between align-items-start mb-3">
            <h2 id="cookie-notice-title" className="h5 mb-0">
              {t('cookieNotice.title')}
            </h2>

            {showCloseButton && onClose ? (
              <button
                type="button"
                className="btn-close"
                aria-label={t('cookieNotice.closeLabel')}
                onClick={onClose}
              />
            ) : null}
          </div>

          <div className="text-muted mb-4">
            <MarkdownArticle markdown={cookieNotice.markdown} allowSitePaths={cookieNotice.bundled} />
          </div>

          {(privacyUrl || termsUrl) && (
            <p className="small text-muted mb-4">
              {t('cookieNotice.linksPrefix')}{' '}
              {privacyUrl ? (
                <a href={privacyUrl} target="_blank" rel="noreferrer">
                  {t('cookieNotice.privacyPolicy')}
                </a>
              ) : null}
              {privacyUrl && termsUrl ? ` ${t('cookieNotice.linksConnector')} ` : null}
              {termsUrl ? (
                <a href={termsUrl} target="_blank" rel="noreferrer">
                  {t('cookieNotice.termsOfService')}
                </a>
              ) : null}
              .
            </p>
          )}

          <div className="d-grid d-sm-flex justify-content-sm-end">
            <button
              type="button"
              className="btn btn-primary"
              onClick={onAccept}
            >
              {t('cookieNotice.acceptLabel')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

CookieNoticeOverlay.propTypes = {
  open: PropTypes.bool.isRequired,
  onAccept: PropTypes.func.isRequired,
  privacyUrl: PropTypes.string,
  termsUrl: PropTypes.string,
  showCloseButton: PropTypes.bool,
  onClose: PropTypes.func
};

export default CookieNoticeOverlay;
