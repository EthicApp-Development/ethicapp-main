import CasePublicationNoticeDialog from '../library/CasePublicationNoticeDialog.jsx';
import CasesFeedback from '../library/CasesFeedback.jsx';
import CaseEditorBar from './CaseEditorBar.jsx';
import CaseForm from './CaseForm.jsx';
import CaseLeaveGuard from './CaseLeaveGuard.jsx';
import '../library/cases-library.scss';

/**
 * What the create and edit pages (#1608) draw around one form: the sticky
 * editor bar, the form with its actions again at the end, the publication
 * notice before a save that makes the case public (frame I), the notices
 * at the bottom of the page (the library's CasesFeedback: "Caso
 * actualizado", a refused save, what the save did to the designs that use
 * the case) and the question before leaving with unsaved changes (frame K).
 *
 * Props:
 * - `form` (useCaseForm), `options` (useCaseFormOptions), `services`
 *   (CASE_EDITOR_SERVICES);
 * - `editor`: useCaseEditorSave;
 * - `caseItem`, `documentProcessing`: on edit;
 * - `onCancel`, `onDuplicate`, `duplicating`;
 * - `allowLeaveRef`: CaseLeaveGuard's.
 */
export default function CaseEditorScreen({
  form,
  options,
  services,
  editor,
  caseItem = null,
  documentProcessing,
  onCancel,
  onDuplicate = null,
  duplicating = false,
  allowLeaveRef
}) {
  return (
    <div className="case-editor-page">
      <CaseEditorBar
        form={form}
        title={caseItem?.title ?? ''}
        caseId={caseItem?.id ?? null}
        saving={editor.saving}
        onSave={editor.save}
        onCancel={onCancel}
      />
      <CaseForm
        form={form}
        options={options}
        services={services}
        caseItem={caseItem}
        documentProcessing={documentProcessing}
        saving={editor.saving}
        onSave={editor.save}
        onCancel={onCancel}
        onDuplicate={onDuplicate}
        duplicating={duplicating}
      />
      <CasesFeedback
        sharing={editor.sharing}
        notice={editor.notice}
        onNoticeAction={() => {}}
        onDismissNotice={editor.dismissNotice}
      />
      {editor.publishing && <CasePublicationNoticeDialog onChoice={editor.choosePublication} />}
      <CaseLeaveGuard when={form.dirty} allowLeaveRef={allowLeaveRef} />
    </div>
  );
}
