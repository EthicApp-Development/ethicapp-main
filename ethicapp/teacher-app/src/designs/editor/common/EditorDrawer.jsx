import { useEffect, useId, useRef } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * A drawer of the editor below 1200 px (#1555, frame G of
 * docs/design/design-editor/): the outline from the left, the inspector
 * from the right, over the phase. It is open while mounted; ✕ and Escape
 * call `onClose`. The focus moves into it when it opens and back to where
 * it was when it closes.
 */
export default function EditorDrawer({ title, side, onClose, children }) {
  const { t } = useTranslation();
  const titleId = useId();
  const drawerRef = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    drawerRef.current?.focus();
    return () => {
      if (opener && typeof opener.focus === 'function' && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  };

  return (
    <>
      <div className="design-editor-drawer-backdrop" aria-hidden="true" onClick={onClose} />
      <div
        ref={drawerRef}
        className={`design-editor-drawer design-editor-drawer-${side}`}
        role="dialog"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="design-editor-drawer-head">
          <h2 className="h6 mb-0" id={titleId}>{title}</h2>
          <button type="button" className="btn-close" aria-label={t('design_editor_close')} onClick={onClose} />
        </div>
        <div className="design-editor-drawer-body">{children}</div>
      </div>
    </>
  );
}
