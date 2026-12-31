import { useTranslation } from '../../i18n/useTranslation.js';
import DesignLink from '../../designs/DesignLink.jsx';
import { casePageTarget } from '../caseLinks.js';
import { CASE_FORM_MODES } from './caseForm.js';
import CaseFormActions from './CaseFormActions.jsx';
import LockNotice from './LockNotice.jsx';
import ProblemSummary from './ProblemSummary.jsx';
import SectionIndex from './SectionIndex.jsx';
import AnalysisSection from './sections/AnalysisSection.jsx';
import AuthorsSection from './sections/AuthorsSection.jsx';
import ContentSection from './sections/ContentSection.jsx';
import DocumentsSection from './sections/DocumentsSection.jsx';
import PdfSection from './sections/PdfSection.jsx';
import SharingSection from './sections/SharingSection.jsx';
import VideosSection from './sections/VideosSection.jsx';
import './case-editor.scss';

/**
 * The case form (#1607, epic #1504), laid out as docs/design/case-editor/
 * decided on 2026-12-31: one page of sections in the order title, language
 * and tags; PDF; videos; documents; authors; visibility, rights and license;
 * and on creation the AI analyses. From 1200 px the section index ("En esta
 * página") is sticky at its right; below, the editor bar's "Secciones" menu
 * replaces it. After a refused save the problem summary heads the form; a
 * case in use starts with the lock notice and shows its content, material
 * and authors as text. "Cancelar" and the save end the form.
 *
 * The create and edit pages (#1608) hold the form's state (useCaseForm),
 * load its options (useCaseFormOptions) and the case, place CaseEditorBar
 * above it and do the saving.
 *
 * Props:
 * - `form`: useCaseForm, with its value;
 * - `options`: useCaseFormOptions (`languages`, `licenses`, `profile`,
 *   `videoSupport`, `documentSupport`, `analysisServices`);
 * - `services`: `{ casesApi, tagsApi }` (CASE_EDITOR_SERVICES);
 * - `caseItem`, `documentProcessing`: GET /cases/:id and its PDF's latest
 *   processing state, on edit;
 * - `saving`, `onSave`, `onCancel`, `onDuplicate`, `duplicating`.
 */
export default function CaseForm({
  form,
  options,
  services,
  caseItem = null,
  documentProcessing,
  saving = false,
  onSave,
  onCancel,
  onDuplicate = null,
  duplicating = false
}) {
  const { t, locale } = useTranslation();
  const { value, mode, locked, shownProblems } = form;
  const creating = mode === CASE_FORM_MODES.CREATE;
  const sectionProps = { value, onChange: form.update, problems: shownProblems };

  return (
    <div className="case-editor-layout">
      <form className="case-editor-form" noValidate onSubmit={(event) => event.preventDefault()}>
        {locked && <LockNotice onDuplicate={onDuplicate} duplicating={duplicating} />}
        <ProblemSummary problems={shownProblems} summaryRef={form.summaryRef} />
        <ContentSection
          {...sectionProps}
          locked={locked}
          languages={options.languages ?? []}
          searchTags={(query) => services.tagsApi.search(query, { scope: 'case', locale })}
        />
        <PdfSection
          {...sectionProps}
          mode={mode}
          locked={locked}
          caseItem={caseItem}
          documentProcessing={documentProcessing}
        />
        <VideosSection
          value={value}
          onChange={form.update}
          locked={locked}
          support={options.videoSupport}
          previewVideo={services.casesApi.previewVideo}
        />
        <DocumentsSection
          value={value}
          onChange={form.update}
          locked={locked}
          support={options.documentSupport}
          previewDocument={services.casesApi.previewDocument}
        />
        <AuthorsSection {...sectionProps} locked={locked} profile={options.profile} />
        <SharingSection
          {...sectionProps}
          showProblems={form.attempted}
          licenses={options.licenses ?? []}
          initialVisibility={caseItem?.visibility ?? null}
          publicDesigns={caseItem?.publicDesigns ?? []}
        />
        {creating && !locked && <AnalysisSection {...sectionProps} services={options.analysisServices} />}
        {!creating && caseItem && (
          <p className="case-editor-analyses-note">
            {t('case_editor_analyses_on_view')}
            {' '}
            <DesignLink target={casePageTarget(caseItem.id)}>{t('case_editor_analyses_view_link')}</DesignLink>
          </p>
        )}
        <CaseFormActions mode={mode} saving={saving} onSave={onSave} onCancel={onCancel} className="case-editor-actions-end" />
      </form>
      <aside className="case-editor-aside d-none d-xl-block">
        <SectionIndex sections={form.sections} />
      </aside>
    </div>
  );
}
