import PropTypes from 'prop-types';
import { Button, Modal } from 'react-bootstrap';

import { useI18n } from '../../app/providers.jsx';
import LegalTextPreview from './LegalTextPreview.jsx';

// A version of a text as users see it, from the history's "View".
function VersionPreviewModal({ preview, onClose }) {
  const { t } = useI18n();

  return (
    <Modal show={Boolean(preview)} onHide={onClose} size="lg" scrollable aria-labelledby="installation-text-preview-title">
      <Modal.Header closeButton closeLabel={t('pages.installationTexts.history.close')}>
        <Modal.Title id="installation-text-preview-title" as="h2" className="h5">
          {preview?.title || ''}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {preview ? <LegalTextPreview markdown={preview.markdown} /> : null}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-primary" onClick={onClose}>{t('pages.installationTexts.history.close')}</Button>
      </Modal.Footer>
    </Modal>
  );
}

VersionPreviewModal.propTypes = {
  preview: PropTypes.shape({ title: PropTypes.string.isRequired, markdown: PropTypes.string.isRequired }),
  onClose: PropTypes.func.isRequired
};

export default VersionPreviewModal;
