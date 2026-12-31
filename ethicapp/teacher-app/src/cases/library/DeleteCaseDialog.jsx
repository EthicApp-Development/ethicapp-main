import { useEffect, useState } from 'react';
import ModalDialog from '../../dashboard/corrections/ModalDialog.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import {
  DELETE_CHOICE_ARCHIVE,
  DELETE_CHOICE_CANCEL,
  DELETE_CHOICE_DELETE,
  deleteRefusalOf,
  designsLosingCase
} from '../model/index.js';

/** The case's uses (GET /cases/:id/uses), read when the dialog opens. */
function useDeleteUses(caseId, casesApi) {
  const [uses, setUses] = useState({ loading: true, failed: false, designs: [], refusal: null });

  useEffect(() => {
    let active = true;
    casesApi.uses(caseId)
      .then((answer) => {
        if (active) {
          setUses({
            loading: false,
            failed: false,
            designs: designsLosingCase(answer),
            refusal: deleteRefusalOf(answer)
          });
        }
      })
      .catch((error) => {
        console.warn('[DeleteCaseDialog] Could not load the case\'s uses.', error);
        if (active) {
          setUses({ loading: false, failed: true, designs: [], refusal: null });
        }
      });
    return () => {
      active = false;
    };
  }, [caseId, casesApi]);

  return uses;
}

function LosingDesigns({ designs }) {
  const { t } = useTranslation();

  if (designs.length === 0) {
    return <p className="case-delete-confirm-no-designs">{t('cases_delete_dialog_designs_none')}</p>;
  }
  return (
    <>
      <p className="case-delete-confirm-designs-label">
        {t(designs.length === 1 ? 'cases_delete_dialog_designs_one' : 'cases_delete_dialog_designs_other', { count: designs.length })}
      </p>
      <ul className="case-delete-confirm-designs">
        {designs.map((design) => (
          <li key={design.id}>
            {design.title ? <span>{design.title}</span> : <em>{t('cases_delete_dialog_design_untitled')}</em>}
            {design.archived && (
              <span className="case-delete-confirm-design-archived text-body-secondary"> · {t('cases_delete_dialog_design_archived')}</span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Asks before deleting a case (#1604, epic #1504), as the AngularJS dialog
 * (services/case-delete-confirm.service.js, #1017): the case is deleted for
 * good with its PDF, pages, videos, documents and analyses; the teacher's
 * designs that will lose it are listed (GET /cases/:id/uses, read when the
 * dialog opens); its copies are kept. It offers to archive instead unless
 * the case is archived already.
 *
 * While the uses load, "Delete case" waits; when they cannot be loaded, the
 * dialog says so and still lets the teacher delete, since the server checks
 * again. When the uses show that the server would refuse (an activity was
 * launched from a design that uses the case, or other teachers' designs
 * keep it), the dialog says why instead of offering "Delete case": the list
 * it was opened from may be stale. "Cancel" has the focus; Escape cancels.
 *
 * - `caseId`, `title` ("" for an untitled case), `canArchive`;
 * - `onChoice(choice)`: DELETE_CHOICE_DELETE, DELETE_CHOICE_ARCHIVE or
 *   DELETE_CHOICE_CANCEL;
 * - `casesApi`: its `uses`.
 */
export default function DeleteCaseDialog({ caseId, title, canArchive, onChoice, casesApi }) {
  const { t } = useTranslation();
  const uses = useDeleteUses(caseId, casesApi);
  const canDelete = !uses.loading && uses.refusal === null;
  const heading = title ? t('cases_delete_dialog_title', { title }) : t('cases_delete_dialog_title_untitled');

  const footer = (
    <>
      {canArchive && (
        <button type="button" className="btn btn-outline-secondary case-delete-confirm-archive" onClick={() => onChoice(DELETE_CHOICE_ARCHIVE)}>
          {t('cases_delete_dialog_archive')}
        </button>
      )}
      <button type="button" className="btn btn-outline-secondary case-delete-confirm-cancel" data-autofocus onClick={() => onChoice(DELETE_CHOICE_CANCEL)}>
        {t('cancel')}
      </button>
      {uses.refusal === null && (
        <button type="button" className="btn btn-danger case-delete-confirm-delete" disabled={!canDelete} onClick={() => onChoice(DELETE_CHOICE_DELETE)}>
          {t('cases_delete_dialog_confirm')}
        </button>
      )}
    </>
  );

  return (
    <ModalDialog title={heading} onCancel={() => onChoice(DELETE_CHOICE_CANCEL)} footer={footer} className="case-delete-confirm">
      {uses.refusal === null && <p className="case-delete-confirm-text">{t('cases_delete_dialog_body')}</p>}

      {uses.loading && (
        <p className="case-delete-confirm-loading text-body-secondary" role="status">
          <i className="fa-solid fa-spinner fa-spin" aria-hidden="true" /> {t('cases_delete_dialog_loading')}
        </p>
      )}
      {uses.failed && <p className="case-delete-confirm-load-failed text-warning">{t('cases_delete_dialog_load_failed')}</p>}

      {uses.refusal && (
        <div className="alert alert-warning case-delete-confirm-refusal">
          {t('cases_delete_dialog_refused')} {t(uses.refusal.key, uses.refusal.params)}.
          {canArchive && <> {t('cases_delete_dialog_refused_archive_hint')}</>}
        </div>
      )}

      {!uses.loading && !uses.failed && uses.refusal === null && <LosingDesigns designs={uses.designs} />}

      {uses.refusal === null && (
        <p className="case-delete-confirm-hint">
          {t('cases_delete_dialog_copies')}
          {canArchive && <> {t('cases_delete_dialog_archive_hint')}</>}
        </p>
      )}
    </ModalDialog>
  );
}
