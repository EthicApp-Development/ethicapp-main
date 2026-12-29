import { useId, useState } from 'react';
import ModalDialog from '../../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * "Mover a la posición…" (#1555, frame D of docs/design/design-editor/):
 * the keyboard's way to drop a phase or a question anywhere in its list.
 * `count`: the list's length; `currentIndex`: where it is (from 0);
 * `onMove(toIndex)` with the index chosen.
 */
export default function MoveToPositionDialog({ title, count, currentIndex, onMove, onCancel }) {
  const { t } = useTranslation();
  const selectId = useId();
  const [toIndex, setToIndex] = useState(currentIndex);

  return (
    <ModalDialog
      title={title}
      onCancel={onCancel}
      className="design-editor-dialog"
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onCancel}>{t('cancel')}</button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={toIndex === currentIndex}
            onClick={() => onMove(toIndex)}
          >
            {t('design_editor_move_confirm')}
          </button>
        </>
      )}
    >
      <label className="form-label" htmlFor={selectId}>{t('design_editor_position_label')}</label>
      <select
        id={selectId}
        className="form-select"
        data-autofocus
        value={toIndex}
        onChange={(event) => setToIndex(Number(event.target.value))}
      >
        {Array.from({ length: count }, (unused, index) => (
          <option key={index} value={index}>
            {index === currentIndex
              ? t('design_editor_position_current', { number: index + 1 })
              : String(index + 1)}
          </option>
        ))}
      </select>
    </ModalDialog>
  );
}
