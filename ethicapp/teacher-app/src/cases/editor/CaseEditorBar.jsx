import { Link } from 'react-router';
import { useTranslation } from '../../i18n/useTranslation.js';
import { casePageTarget } from '../caseLinks.js';
import { casesListTarget } from '../library/casesListLocation.js';
import { CASE_FORM_MODES } from './caseForm.js';
import CaseFormActions from './CaseFormActions.jsx';
import CaseFormState from './CaseFormState.jsx';
import EditorBarLayout from './EditorBarLayout.jsx';
import SectionsMenu from './SectionsMenu.jsx';

/**
 * The case editor's bar (#1607; frames A to K of docs/design/case-editor/),
 * sticky at the top of the page (EditorBarLayout): "← Casos" (the library
 * as the teacher left it, casesListTarget), the page's title ("Crear caso",
 * or the case's title on edit), the form's state, the "Secciones" menu
 * below 1200 px, "Ver caso" on edit, "Cancelar" and the save. The create and
 * edit pages (#1608) place it above CaseForm.
 *
 * Props: `{ form, title, caseId, saving, onSave, onCancel }`: `form` from
 * useCaseForm; `title` and `caseId` the saved case's, on edit.
 */
export default function CaseEditorBar({ form, title = '', caseId = null, saving = false, onSave, onCancel }) {
  const { t } = useTranslation();
  const creating = form.mode === CASE_FORM_MODES.CREATE;

  return (
    <EditorBarLayout
      backTo={casesListTarget()}
      backLabel={t('cases_page_title')}
      title={creating ? t('ethical_cases_new_title') : (title || t('ethical_cases_edit_title'))}
      state={<CaseFormState form={form} saving={saving} />}
    >
      <div className="d-xl-none">
        <SectionsMenu sections={form.sections} />
      </div>
      {!creating && caseId !== null && (
        <Link to={casePageTarget(caseId)} className="btn btn-link btn-sm">{t('case_editor_view_case')}</Link>
      )}
      <CaseFormActions mode={form.mode} saving={saving} onSave={onSave} onCancel={onCancel} />
    </EditorBarLayout>
  );
}
