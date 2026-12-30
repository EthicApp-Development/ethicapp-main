import { useState } from 'react';
import ModalDialog from '../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../i18n/useTranslation.js';

/**
 * Asks before emailing a password reset link to `email` (#1583), as the
 * AngularJS page's dialog did, without its reCAPTCHA. "Accept" sends the
 * request and closes the dialog once it is sent; a failure keeps the dialog
 * open with its message. "Cancel", the close button and Escape close it.
 *
 * - `onConfirm()`: resolves with whether the email was sent.
 * - `onClose()`.
 */
export default function PasswordResetDialog({ email, onConfirm, onClose }) {
  const { t } = useTranslation();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);

  const confirm = async () => {
    setSending(true);
    setFailed(false);
    const sent = await onConfirm();
    if (sent) {
      onClose();
      return;
    }
    setSending(false);
    setFailed(true);
  };

  const footer = (
    <>
      <button type="button" className="btn btn-outline-secondary" data-autofocus disabled={sending} onClick={onClose}>
        {t('cancel')}
      </button>
      <button type="button" className="btn btn-primary" disabled={sending} onClick={confirm}>
        {t('accept')}
      </button>
    </>
  );

  return (
    <ModalDialog
      title={t('change_password')}
      onCancel={onClose}
      busy={sending}
      footer={footer}
      closeLabel={t('profile_password_reset_close')}
      className="profile-password-reset-dialog"
    >
      <p className={failed ? undefined : 'mb-0'}>
        {t('password_reset_modal_message')} <strong>{email}</strong>.
      </p>
      {failed && (
        <div className="alert alert-danger mb-0" role="alert">{t('profile_password_reset_error')}</div>
      )}
    </ModalDialog>
  );
}
