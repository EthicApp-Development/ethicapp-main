import {
  DELETE_CHOICE_ARCHIVE,
  DELETE_CHOICE_CANCEL,
  DELETE_CHOICE_DELETE
} from '@ethicapp/teacher-helpers/design-action-feedback.js';
import ModalDialog from '../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * Asks before deleting a design (#1553, epic #1505), as the AngularJS
 * dialog (services/design-delete-confirm.service.js, #978): the design is
 * deleted for good with its phases and questions, and its copies are kept
 * (#963). It offers to archive the design instead unless it is archived
 * already. "Cancel" has the focus; Escape cancels too.
 *
 * - `title`, `canArchive`;
 * - `onChoice(choice)`: DELETE_CHOICE_DELETE, DELETE_CHOICE_ARCHIVE or
 *   DELETE_CHOICE_CANCEL.
 */
export default function DeleteDesignDialog({ title, canArchive, onChoice }) {
  const { t } = useTranslation();
  const heading = title
    ? t('designs_delete_dialog_title', { title })
    : t('designs_delete_dialog_title_untitled');

  const footer = (
    <>
      {canArchive && (
        <button type="button" className="btn btn-outline-secondary" onClick={() => onChoice(DELETE_CHOICE_ARCHIVE)}>
          {t('designs_delete_dialog_archive')}
        </button>
      )}
      <button type="button" className="btn btn-outline-secondary" data-autofocus onClick={() => onChoice(DELETE_CHOICE_CANCEL)}>
        {t('cancel')}
      </button>
      <button type="button" className="btn btn-danger" onClick={() => onChoice(DELETE_CHOICE_DELETE)}>
        {t('designs_delete_dialog_confirm')}
      </button>
    </>
  );

  return (
    <ModalDialog
      title={heading}
      onCancel={() => onChoice(DELETE_CHOICE_CANCEL)}
      footer={footer}
      className="design-delete-dialog"
    >
      <p>{t('designs_delete_dialog_body')}</p>
      {canArchive && <p className="design-delete-dialog-hint mb-0">{t('designs_delete_dialog_archive_hint')}</p>}
    </ModalDialog>
  );
}
