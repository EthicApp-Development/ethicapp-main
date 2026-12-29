import ModalDialog from '../../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';

/** The confirmation before deleting a question that the phase's agents receive (#1555). */
export default function ItemDeleteDialog({ code, onConfirm, onCancel }) {
  const { t } = useTranslation();

  return (
    <ModalDialog
      title={t('design_editor_delete_item_title', { code })}
      onCancel={onCancel}
      className="design-editor-dialog"
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onCancel}>{t('cancel')}</button>
          <button type="button" className="btn btn-danger" data-autofocus onClick={onConfirm}>
            {t('design_editor_delete_item_confirm')}
          </button>
        </>
      )}
    >
      <p className="mb-0">{t('design_editor_delete_item_context')}</p>
    </ModalDialog>
  );
}
