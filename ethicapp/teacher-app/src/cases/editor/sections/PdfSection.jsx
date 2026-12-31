import { useRef, useState } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import {
  CASE_FORM_FIELD_IDS,
  CASE_FORM_MODES,
  casePdfState,
  formatFileSize,
  problemMessagesAt,
  withPdfFile
} from '../caseForm.js';
import EditorSection from './EditorSection.jsx';
import FieldMessages from './FieldMessages.jsx';
import { invalidProps } from './fieldProps.js';

const CHOOSE_ID = CASE_FORM_FIELD_IDS.pdf;
const INPUT_ID = 'case-editor-pdf-input';

const STATUS_TONES = Object.freeze({
  ready: 'success',
  processing: 'warning',
  'pdf-error': 'danger'
});

function PdfIcon() {
  return <span className="case-editor-pdf-icon" aria-hidden="true">PDF</span>;
}

function pagesText(t, count) {
  return count === 1 ? t('case_editor_pdf_pages_one') : t('case_editor_pdf_pages_other', { count });
}

/** The chosen file, before it is uploaded (frame B). */
function ChosenPdf({ file, onChange, onRemove, locale }) {
  const { t } = useTranslation();
  return (
    <div className="case-editor-pdf-file">
      <PdfIcon />
      <div className="case-editor-pdf-file-body">
        <strong className="case-editor-pdf-name">{file.name}</strong>
        <div className="small text-body-secondary">
          {[formatFileSize(file.size, locale), t('case_editor_pdf_uploads_on_save')].filter(Boolean).join(' · ')}
        </div>
      </div>
      <div className="case-editor-pdf-actions">
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onChange}>
          {t('case_editor_pdf_change')}
        </button>
        <button type="button" className="btn btn-outline-danger btn-sm" onClick={onRemove}>
          {t('case_editor_pdf_remove')}
        </button>
      </div>
    </div>
  );
}

/** The stored PDF on the edit page (frames C, D and J). */
function StoredPdf({ caseItem, documentProcessing, locked, onReplace, locale }) {
  const { t } = useTranslation();
  const pdf = casePdfState(caseItem, { documentProcessing });
  const details = [
    pdf.pageCount ? pagesText(t, pdf.pageCount) : null,
    formatFileSize(pdf.byteCount, locale)
  ].filter(Boolean).join(' · ');
  const placeholders = pdf.status === 'processing' && pdf.pageCount
    ? Array.from({ length: Math.min(pdf.pageCount, 3) }, (_unused, index) => index + 1)
    : [];

  return (
    <>
      <div className="case-editor-pdf-file">
        <PdfIcon />
        <div className="case-editor-pdf-file-body">
          <strong className="case-editor-pdf-name">{t('case_editor_pdf_current')}</strong>
          <div className="small text-body-secondary d-flex flex-wrap align-items-center gap-2">
            {details && <span>{details}</span>}
            <span className={`badge rounded-pill text-bg-${STATUS_TONES[pdf.status]} case-editor-pdf-status`}>
              {t(pdf.labelKey)}
            </span>
          </div>
        </div>
        <div className="case-editor-pdf-actions">
          {pdf.pdfUrl && (
            <a className="btn btn-outline-secondary btn-sm" href={pdf.pdfUrl} target="_blank" rel="noopener noreferrer">
              {t('case_view_open_pdf')}
            </a>
          )}
          {!locked && (
            <button type="button" id={CHOOSE_ID} className="btn btn-outline-primary btn-sm" onClick={onReplace}>
              {t('cases_action_replace_pdf')}
            </button>
          )}
        </div>
      </div>
      {pdf.pages.length > 0 && (
        <ol className="case-editor-pdf-pages list-unstyled">
          {pdf.pages.map((page) => (
            <li key={page.sequenceNumber}>
              <img
                src={page.src}
                alt={t('ethical_cases_document_page_alt', { page: page.sequenceNumber })}
                loading="lazy"
              />
            </li>
          ))}
        </ol>
      )}
      {placeholders.length > 0 && (
        <ol className="case-editor-pdf-pages case-editor-pdf-pages-pending list-unstyled" aria-hidden="true">
          {placeholders.map((page) => <li key={page}><span>{page}</span></li>)}
        </ol>
      )}
      {pdf.status === 'processing' && <p className="form-text mb-0">{t('case_editor_pdf_processing_note')}</p>}
      {pdf.status === 'pdf-error' && <p className="form-text mb-0">{t('case_editor_pdf_failed_note')}</p>}
    </>
  );
}

/**
 * "PDF del caso" (#1607; frames A, B, C, D and J), the case's text, second
 * on the page:
 *
 * - creating: a drop zone that also opens the file chooser ("elige un
 *   archivo"), with the limits; once chosen, the file's name and size,
 *   "Cambiar archivo" and "Quitar";
 * - editing: the stored PDF, its pages, the state of its page images, its
 *   first pages, "Abrir PDF" and "Reemplazar PDF", or the replacement chosen;
 * - a case in use: the stored PDF, which can still be opened.
 *
 * A file that is not a PDF of at most 5 MB is refused at once, with today's
 * messages. The file input is labelled "Adjuntar archivo PDF del caso" and
 * reached by keyboard through the buttons that open it.
 *
 * Props: `{ mode, value, onChange(updater), problems, locked, caseItem,
 * documentProcessing }`: `caseItem` and `documentProcessing` (GET
 * /cases/:id and its polling) on the edit page only.
 */
export default function PdfSection({
  mode,
  value,
  onChange,
  problems,
  locked = false,
  caseItem = null,
  documentProcessing
}) {
  const { t, locale } = useTranslation();
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const creating = mode === CASE_FORM_MODES.CREATE;
  const messages = [...problemMessagesAt(problems, CHOOSE_ID), value.uploadErrorKey].filter(Boolean);
  const invalid = messages.length > 0;

  const choose = (file) => onChange((form) => withPdfFile(form, file ?? null));
  const openChooser = () => inputRef.current?.click();
  const dropProps = locked ? {} : {
    onDragOver(event) {
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave(event) {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        setDragging(false);
      }
    },
    onDrop(event) {
      event.preventDefault();
      setDragging(false);
      const [file] = event.dataTransfer?.files ?? [];
      if (file) {
        choose(file);
      }
    }
  };

  let body;
  if (value.pdf) {
    body = <ChosenPdf file={value.pdf} locale={locale} onChange={openChooser} onRemove={() => choose(null)} />;
  } else if (!creating && caseItem) {
    body = (
      <StoredPdf
        caseItem={caseItem}
        documentProcessing={documentProcessing}
        locked={locked}
        locale={locale}
        onReplace={openChooser}
      />
    );
  } else {
    body = (
      <div className={`case-editor-dropzone${dragging ? ' is-dragging' : ''}${invalid ? ' is-invalid' : ''}`}>
        <i className="fa-solid fa-file-arrow-up case-editor-dropzone-icon" aria-hidden="true" />
        <div>
          <p className="mb-1">
            <strong>{t('case_editor_pdf_drop')}</strong>
            {' '}
            <button
              type="button"
              id={CHOOSE_ID}
              className="btn btn-link p-0 align-baseline case-editor-dropzone-choose"
              onClick={openChooser}
              {...invalidProps(CHOOSE_ID, messages)}
            >
              {t('case_editor_pdf_choose')}
            </button>
          </p>
          <p className="small text-body-secondary mb-0">{t('case_editor_pdf_limits')}</p>
        </div>
      </div>
    );
  }

  return (
    <EditorSection sectionId="pdf" titleKey="ethical_cases_file" required={creating} locked={locked}>
      <div className="case-editor-field case-editor-pdf" {...dropProps}>
        {body}
        {!locked && (
          <input
            ref={inputRef}
            id={INPUT_ID}
            type="file"
            accept="application/pdf"
            className="visually-hidden"
            tabIndex={-1}
            aria-label={t('ethical_cases_attach_file')}
            onChange={(event) => {
              const [file] = event.target.files ?? [];
              // Choosing the same file again after "Quitar" fires again.
              event.target.value = '';
              if (file) {
                choose(file);
              }
            }}
          />
        )}
        <FieldMessages fieldId={CHOOSE_ID} messageKeys={messages} />
      </div>
    </EditorSection>
  );
}
