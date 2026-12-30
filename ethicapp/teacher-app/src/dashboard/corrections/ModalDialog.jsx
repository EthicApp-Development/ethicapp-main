import { useEffect, useId, useRef } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useLatest } from '../bar/useLatest.js';
import './corrections.scss';

/**
 * A modal dialog of the dashboard (#1534, epic #1502), on the browser's
 * `<dialog>` with `showModal()`: the rest of the page is inert while it is
 * open, so the focus stays in it, and Escape asks to close it. It is open
 * while mounted; the opener unmounts it to close it. Its parts are
 * Bootstrap's modal header, body and footer.
 *
 * - `title`: the heading, which names the dialog.
 * - `onCancel()`: Escape and the close button; not called while `busy`, so a
 *   request that runs keeps the dialog open, as the AngularJS dialogs did.
 * - `footer`: the actions.
 * - `closeLabel`: the close button's name, "Cancel" by default; a dialog
 *   whose footer has a "Cancel" button names it otherwise.
 * - An element inside with `data-autofocus` takes the focus when the dialog
 *   opens; otherwise the browser focuses the first focusable element. The
 *   focus goes back to where it was once the dialog closes.
 */
export default function ModalDialog({ title, onCancel, busy = false, footer = null, closeLabel = null, className = '', children }) {
  const { t } = useTranslation();
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef(null);
  const busyRef = useLatest(busy);
  const onCancelRef = useLatest(onCancel);

  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;

    if (typeof dialog.showModal === 'function' && !dialog.open) {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    dialog.querySelector('[data-autofocus]')?.focus();

    return () => {
      if (dialog.open && typeof dialog.close === 'function') {
        dialog.close();
      }
      if (opener && typeof opener.focus === 'function' && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  // Escape fires `cancel`; the dialog closes only when its opener says so.
  const handleCancel = (event) => {
    event.preventDefault();
    if (!busyRef.current) {
      onCancelRef.current?.();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={`dashboard-modal ${className}`.trim()}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={handleCancel}
    >
      <div className="modal-content">
        <div className="modal-header">
          <h2 className="modal-title h5" id={titleId}>{title}</h2>
          <button
            type="button"
            className="btn-close"
            aria-label={closeLabel ?? t('cancel')}
            disabled={busy}
            onClick={() => onCancel?.()}
          />
        </div>
        <div className="modal-body" id={bodyId} aria-busy={busy ? 'true' : 'false'}>
          {children}
        </div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </dialog>
  );
}
