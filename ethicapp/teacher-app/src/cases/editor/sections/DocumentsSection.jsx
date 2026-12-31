import { googleDocumentKey } from '@ethicapp/common/google-document-urls.js';
import {
  MAX_CASE_DOCUMENTS,
  addCaseDocument,
  caseDocumentControlKey,
  caseDocumentFromPreview,
  caseDocumentIconClass,
  caseDocumentName,
  caseDocumentTypeKey,
  caseDocumentWarningKey,
  checkCaseDocumentKey,
  checkCaseDocumentUrl,
  documentPreviewErrorKey,
  formatDocumentModifiedTime,
  isPublishedCaseDocument,
  moveCaseDocument,
  removeCaseDocument
} from '@ethicapp/teacher-helpers/case-documents-form.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { helperErrorOf } from '../caseForm.js';
import EditorSection from './EditorSection.jsx';
import MaterialListEditor from './MaterialListEditor.jsx';

const KEYS = Object.freeze({
  list: 'case_documents_list_label',
  empty: 'case_documents_empty',
  none: 'case_editor_documents_none',
  moveUp: 'case_documents_move_up',
  moveDown: 'case_documents_move_down',
  remove: 'case_documents_remove',
  urlLabel: 'case_documents_url_label',
  urlHelp: 'case_documents_url_help',
  add: 'case_documents_add',
  previewing: 'case_documents_previewing',
  limitReached: 'case_documents_limit_reached',
  previewHeading: 'case_documents_preview_heading',
  addToCase: 'case_documents_add_to_case',
  discard: 'case_documents_discard',
  notConfigured: 'case_documents_not_configured',
  supportError: 'case_documents_support_error',
  previewReady: 'case_documents_preview_ready_announcement',
  added: 'case_documents_added_announcement',
  removed: 'case_documents_removed_announcement',
  moved: 'case_documents_moved_announcement'
});

function DocumentIcon({ caseDocument }) {
  const { t } = useTranslation();
  return (
    <span className="case-editor-document-icon">
      <i className={`fa-solid ${caseDocumentIconClass(caseDocument)}`} aria-hidden="true" />
      <span className="visually-hidden">{t(caseDocumentTypeKey(caseDocument))}</span>
    </span>
  );
}

function DocumentMeta({ caseDocument, showType = false }) {
  const { t, locale } = useTranslation();
  const modified = formatDocumentModifiedTime(caseDocument.availability?.modifiedTime, locale);
  const published = isPublishedCaseDocument(caseDocument);
  if (!showType && !modified && !published) {
    return null;
  }
  return (
    <div className="case-editor-material-meta">
      {showType && <span aria-hidden="true">{t(caseDocumentTypeKey(caseDocument))}</span>}
      {published && <span className="badge rounded-pill text-bg-light border">{t('case_documents_published')}</span>}
      {modified && <span>{`${t('case_documents_modified')}: ${modified}`}</span>}
    </div>
  );
}

/**
 * "Documentos anexos" (#1607; frames C and F): the case's public Google
 * Docs, Sheets, Slides and Drive files, in their order, up to 20, added
 * through their preview (POST /cases/documents/preview). Each shows its
 * type, name, when it was modified, Google's warnings and what a refused
 * save said about it (`documentFieldErrors`, by "<kind>:<id>").
 *
 * Props: `{ value, onChange(updater), locked, support, previewDocument(url) }`:
 * `previewDocument` is casesApi.previewDocument.
 */
export default function DocumentsSection({ value, onChange, locked = false, support, previewDocument }) {
  const { t } = useTranslation();
  const documents = value.documents;

  const renderItem = (caseDocument) => {
    const warningKey = caseDocumentWarningKey(caseDocument);
    const errorKey = value.documentFieldErrors?.[googleDocumentKey(caseDocument)];
    return (
      <div className="case-editor-document">
        <DocumentIcon caseDocument={caseDocument} />
        <div>
          <strong className="case-editor-material-name">{caseDocumentName(caseDocument)}</strong>
          <DocumentMeta caseDocument={caseDocument} />
          {warningKey && (
            <p className="case-editor-material-notice text-warning-emphasis">
              <i className="fa-solid fa-triangle-exclamation me-1" aria-hidden="true" />
              {t(warningKey)}
            </p>
          )}
          {errorKey && (
            <p className="case-editor-material-notice text-danger">
              <i className="fa-solid fa-circle-exclamation me-1" aria-hidden="true" />
              {t(errorKey)}
            </p>
          )}
        </div>
      </div>
    );
  };

  const renderPreview = (caseDocument, titleId) => (
    <div className="case-editor-document">
      <DocumentIcon caseDocument={caseDocument} />
      <div>
        <h3 id={titleId} className="case-editor-material-name h6">{caseDocumentName(caseDocument)}</h3>
        <DocumentMeta caseDocument={caseDocument} showType />
      </div>
    </div>
  );

  return (
    <EditorSection
      sectionId="documents"
      titleKey="case_documents_section"
      locked={locked}
      aside={!locked && (
        <span className="case-editor-section-count">
          {t('case_editor_material_count', { count: documents.length, max: MAX_CASE_DOCUMENTS })}
        </span>
      )}
    >
      <MaterialListEditor
        idPrefix="caseDocument"
        keys={KEYS}
        items={documents}
        onChange={(next, { removed }) => onChange((form) => {
          const documentFieldErrors = { ...form.documentFieldErrors };
          if (removed) {
            delete documentFieldErrors[googleDocumentKey(removed)];
          }
          return { ...form, documents: next, documentFieldErrors };
        })}
        itemKey={googleDocumentKey}
        controlKey={caseDocumentControlKey}
        itemName={caseDocumentName}
        max={MAX_CASE_DOCUMENTS}
        support={support}
        locked={locked}
        placeholder="https://docs.google.com/document/d/..."
        checkUrl={checkCaseDocumentUrl}
        // A drive.google.com link may preview as a Doc already in the list.
        checkItem={(list, caseDocument) => checkCaseDocumentKey(list, googleDocumentKey(caseDocument))}
        addItem={addCaseDocument}
        moveItem={moveCaseDocument}
        removeItem={removeCaseDocument}
        requestPreview={async (url) => caseDocumentFromPreview(await previewDocument(url))}
        previewErrorKey={(error) => documentPreviewErrorKey(helperErrorOf(error))}
        renderItem={renderItem}
        renderPreview={renderPreview}
      />
    </EditorSection>
  );
}
