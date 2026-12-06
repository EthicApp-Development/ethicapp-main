import PropTypes from 'prop-types';
import { Alert, Button, Card, Col, Form, Row } from 'react-bootstrap';

import { useI18n } from '../../app/providers.jsx';
import { hasSitePathLinks } from './bundledText.js';
import LegalTextPreview from './LegalTextPreview.jsx';
import { MAX_CONTENT_LENGTH, documentLabelKey } from './installationTexts.js';

const TEXTAREA_ID = 'installation-text-markdown';

// The Markdown editor beside the live preview. The page owns the draft and
// the actions; `state` comes from installationTexts.editorState.
function TextEditorView({
  documentKey,
  draft,
  state,
  bundledNotice,
  bundledAvailable,
  onChange,
  onLoadBundled,
  onDiscard,
  onCancel,
  onReview
}) {
  const { t, locale } = useI18n();
  const numberFormat = new Intl.NumberFormat(locale.replace('_', '-'));

  return (
    <>
      <Row className="g-3 mb-3">
        <Col lg={6}>
          <Card className="h-100">
            <Card.Body>
              <Form.Group controlId={TEXTAREA_ID}>
                <Form.Label className="fw-semibold">{t('pages.installationTexts.editor.markdownLabel')}</Form.Label>
                <Form.Control
                  as="textarea"
                  rows={22}
                  className="font-monospace small"
                  value={draft}
                  onChange={(event) => onChange(event.target.value)}
                  isInvalid={state.overLimit}
                  aria-describedby={`${TEXTAREA_ID}-help ${TEXTAREA_ID}-count`}
                  spellCheck
                />
                <Form.Text id={`${TEXTAREA_ID}-help`} className="d-block">
                  {t('pages.installationTexts.editor.help')}
                </Form.Text>
                <Form.Text
                  id={`${TEXTAREA_ID}-count`}
                  className={`d-block ${state.overLimit ? 'text-danger fw-semibold' : ''}`}
                  data-testid="installation-text-count"
                >
                  {t('pages.installationTexts.editor.count', {
                    count: numberFormat.format(state.characters),
                    limit: numberFormat.format(MAX_CONTENT_LENGTH)
                  })}
                </Form.Text>
              </Form.Group>

              {state.overLimit ? (
                <Alert variant="danger" className="mt-3 mb-0" data-testid="installation-text-over-limit">
                  {t('pages.installationTexts.editor.overLimit')}
                </Alert>
              ) : null}
              {hasSitePathLinks(draft) ? (
                <Alert variant="warning" className="mt-3 mb-0" data-testid="installation-text-site-links">
                  {t('pages.installationTexts.editor.sitePathLinks')}
                </Alert>
              ) : null}
              {bundledNotice ? (
                <Alert
                  variant={bundledNotice === 'valuesUnavailable' ? 'warning' : 'info'}
                  className="mt-3 mb-0"
                  data-testid="installation-text-bundled-notice"
                >
                  {t(`pages.installationTexts.editor.bundledNotice.${bundledNotice}`)}
                </Alert>
              ) : null}
            </Card.Body>
          </Card>
        </Col>
        <Col lg={6}>
          <Card className="h-100">
            <Card.Body>
              <h2 className="h6 fw-semibold mb-1">{t('pages.installationTexts.editor.previewLabel')}</h2>
              <p className="small text-body-secondary">
                {t('pages.installationTexts.editor.previewHelp', {
                  where: t(documentLabelKey(documentKey, 'previewWhere'))
                })}
              </p>
              <div className="border rounded p-3 installation-text-preview" aria-live="polite">
                <LegalTextPreview markdown={draft} emptyText={t('pages.installationTexts.editor.emptyPreview')} />
              </div>
            </Card.Body>
          </Card>
        </Col>
      </Row>

      <div className="d-flex flex-wrap justify-content-between gap-2">
        <div className="d-flex flex-wrap gap-2">
          <Button variant="outline-primary" onClick={onLoadBundled} disabled={!bundledAvailable}>
            {t('pages.installationTexts.editor.loadBundled')}
          </Button>
          <Button variant="outline-primary" onClick={onDiscard} disabled={!state.dirty}>
            {t('pages.installationTexts.editor.discard')}
          </Button>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <Button variant="outline-primary" onClick={onCancel}>
            {t('pages.installationTexts.editor.cancel')}
          </Button>
          <Button onClick={onReview} disabled={!state.canReview} data-testid="installation-text-review">
            {t('pages.installationTexts.editor.review')}
          </Button>
        </div>
      </div>
      {state.unchanged && !state.empty ? (
        <p className="small text-body-secondary text-end mt-2 mb-0">{t('pages.installationTexts.editor.unchangedHint')}</p>
      ) : null}
    </>
  );
}

TextEditorView.propTypes = {
  documentKey: PropTypes.string.isRequired,
  draft: PropTypes.string.isRequired,
  state: PropTypes.shape({
    characters: PropTypes.number.isRequired,
    empty: PropTypes.bool.isRequired,
    overLimit: PropTypes.bool.isRequired,
    dirty: PropTypes.bool.isRequired,
    unchanged: PropTypes.bool.isRequired,
    canReview: PropTypes.bool.isRequired
  }).isRequired,
  // 'loaded' or 'valuesUnavailable' after the bundled text was loaded.
  bundledNotice: PropTypes.oneOf(['', 'loaded', 'valuesUnavailable']),
  bundledAvailable: PropTypes.bool.isRequired,
  onChange: PropTypes.func.isRequired,
  onLoadBundled: PropTypes.func.isRequired,
  onDiscard: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
  onReview: PropTypes.func.isRequired
};

export default TextEditorView;
