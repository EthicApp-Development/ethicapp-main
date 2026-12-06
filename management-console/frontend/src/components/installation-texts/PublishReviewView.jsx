import PropTypes from 'prop-types';
import { Alert, Button, Card, Form } from 'react-bootstrap';

import { useI18n } from '../../app/providers.jsx';
import {
  MAX_CHANGE_REASON_LENGTH,
  characterCount,
  describeChanges,
  documentLabelKey,
  formatPublicationDate,
  localeLabelKey,
  publishConsequences,
  summarizeChanges
} from './installationTexts.js';

const REASON_ID = 'installation-text-change-reason';

// What publishing changes, the change from the text users see now and the
// optional reason. Publishing itself asks for the step-up confirmation in
// the console's dialog (passkey, or password and reCAPTCHA).
function PublishReviewView({
  documentKey,
  locale: textLocale,
  draft,
  nextVersion,
  current,
  previousText,
  changeReason,
  accountsAsked = null,
  busy,
  onChangeReason,
  onBack,
  onPublish
}) {
  const { t, locale } = useI18n();
  const documentName = t(documentLabelKey(documentKey, 'name'));
  const reasonLength = characterCount(changeReason.trim());
  const reasonTooLong = reasonLength > MAX_CHANGE_REASON_LENGTH;
  const replaces = current
    ? t('pages.installationTexts.publish.replacesVersion', {
        version: current.version,
        date: formatPublicationDate(current.publishedAt, locale)
      })
    : t('pages.installationTexts.publish.replacesBundled');

  return (
    <Card className="installation-text-review">
      <Card.Body>
        <h2 className="h4">{t('pages.installationTexts.publish.title', { version: nextVersion, document: documentName })}</h2>
        <p className="text-body-secondary">
          {t(localeLabelKey(textLocale))}
          {' · '}
          {replaces}
        </p>

        <Alert variant="warning" data-testid="installation-text-consequences">
          <Alert.Heading as="h3" className="h6 fw-semibold">
            {t('pages.installationTexts.publish.consequencesTitle')}
          </Alert.Heading>
          <ul className="mb-0 ps-3">
            {publishConsequences({
              t,
              documentKey,
              currentVersion: current?.version ?? null,
              accountsAsked,
              locale
            }).map((sentence) => (
              <li key={sentence}>{sentence}</li>
            ))}
          </ul>
        </Alert>

        {previousText !== null ? (
          <div className="mb-3">
            <h3 className="h6 fw-semibold mb-1">
              {current
                ? t('pages.installationTexts.publish.changesFromVersion', { version: current.version })
                : t('pages.installationTexts.publish.changesFromBundled')}
            </h3>
            <p className="text-body-secondary mb-1" data-testid="installation-text-changes">
              {describeChanges(summarizeChanges(previousText, draft), t, locale)}
            </p>
            <Button variant="link" className="p-0" onClick={onBack} disabled={busy}>
              {t('pages.installationTexts.publish.backToText')}
            </Button>
          </div>
        ) : null}

        <Form.Group controlId={REASON_ID} className="mb-3">
          <Form.Label className="fw-semibold">{t('pages.installationTexts.publish.reasonLabel')}</Form.Label>
          <Form.Control
            value={changeReason}
            onChange={(event) => onChangeReason(event.target.value)}
            isInvalid={reasonTooLong}
            disabled={busy}
            aria-describedby={`${REASON_ID}-count`}
          />
          <Form.Text id={`${REASON_ID}-count`} className={reasonTooLong ? 'text-danger' : ''}>
            {t('pages.installationTexts.publish.reasonCount', { count: reasonLength, limit: MAX_CHANGE_REASON_LENGTH })}
          </Form.Text>
        </Form.Group>

        <div className="d-flex flex-wrap justify-content-end gap-2">
          <Button variant="outline-primary" onClick={onBack} disabled={busy}>
            {t('pages.installationTexts.publish.cancel')}
          </Button>
          <Button onClick={onPublish} disabled={busy || reasonTooLong} data-testid="installation-text-publish">
            {t('pages.installationTexts.publish.confirm', { version: nextVersion })}
          </Button>
        </div>
      </Card.Body>
    </Card>
  );
}

PublishReviewView.propTypes = {
  documentKey: PropTypes.string.isRequired,
  locale: PropTypes.string.isRequired,
  draft: PropTypes.string.isRequired,
  nextVersion: PropTypes.number.isRequired,
  // The current installation text, or null while the bundled text applies.
  current: PropTypes.shape({ version: PropTypes.number.isRequired, publishedAt: PropTypes.string }),
  // The text users see now, to summarize the change; null when unknown.
  previousText: PropTypes.string,
  changeReason: PropTypes.string.isRequired,
  // The accounts a publication asks to accept it (#1250), or null when
  // unknown or not asked.
  accountsAsked: PropTypes.number,
  busy: PropTypes.bool.isRequired,
  onChangeReason: PropTypes.func.isRequired,
  onBack: PropTypes.func.isRequired,
  onPublish: PropTypes.func.isRequired
};

export default PublishReviewView;
