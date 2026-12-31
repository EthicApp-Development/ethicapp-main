// The case form's value and rules (#1607, epic #1504): plain functions, no
// React, that the form's sections (07) and the create and edit pages (08)
// share. They port what the AngularJS CasesController and case-form-editor
// kept on `vm.form`, in the layout docs/design/case-editor/ decided:
//
// - the form's value, empty or from GET /cases/:id, and back to the form
//   model casesApi.create and casesApi.update read (caseFormData), or to the
//   sharing fields PATCH /cases/:id/sharing takes on a locked case;
// - the problems that keep it from being saved, each tied to its section and
//   to the element that holds it;
// - the section index: which sections the page shows, which are locked,
//   complete or have problems;
// - the lock of a case an activity has used, and what a refused save marks.
//
// The value keeps the AngularJS form model's names, plus what only the page
// shows: `currentPdfPath`, `uploadErrorKey`, `videoFieldErrors`,
// `documentFieldErrors` and `isFirstAuthorCurrentUser`.
import { getPdfUrl, getRenderedImages } from '@ethicapp/shared/case-material/caseDocument.js';
import {
  caseAnalysisSaveErrorKey,
  hasMissingCaseAnalysisSelection,
  selectedCaseAnalysisServiceIds
} from '@ethicapp/teacher-helpers/case-analysis-options.js';
import {
  caseDocumentFieldErrorKeys,
  caseDocumentKeys,
  caseDocumentSaveErrorKey,
  caseDocumentsFromCase
} from '@ethicapp/teacher-helpers/case-documents-form.js';
import {
  caseVideoFieldErrorKeys,
  caseVideoIds,
  caseVideoSaveErrorKey,
  caseVideosFromCase
} from '@ethicapp/teacher-helpers/case-videos-form.js';
import { DEFAULT_CASE_LICENSE, missingSharingFields } from '../../designs/share/caseSharingForm.js';

/** The form creates a case, or edits one. */
export const CASE_FORM_MODES = Object.freeze({ CREATE: 'create', EDIT: 'edit' });

/** The largest PDF the case API takes (backend/middleware/upload.js). */
export const MAX_CASE_PDF_BYTES = 5 * 1024 * 1024;

const PDF_MIME_TYPE = 'application/pdf';
const DEFAULT_LANGUAGE_CODE = 'es_CL';
// An address with a name, "@" and a domain with a dot, as the AngularJS
// author editor checks it.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The form's sections, in the order of the decisions of 2026-12-31: the
 * case's content first, then who wrote it and how it is shared. `lockable`
 * sections show as text on a case an activity has used; `createOnly` ones
 * only on creation.
 */
export const CASE_FORM_SECTIONS = Object.freeze([
  Object.freeze({ id: 'content', titleKey: 'case_editor_section_content', required: true, lockable: true }),
  Object.freeze({ id: 'pdf', titleKey: 'ethical_cases_file', required: true, requiredOnCreateOnly: true, lockable: true }),
  Object.freeze({ id: 'videos', titleKey: 'case_videos_section', lockable: true }),
  Object.freeze({ id: 'documents', titleKey: 'case_documents_section', lockable: true }),
  Object.freeze({ id: 'authors', titleKey: 'ethical_case_authors', required: true, lockable: true }),
  Object.freeze({ id: 'sharing', titleKey: 'case_editor_section_sharing', required: true }),
  Object.freeze({ id: 'analyses', titleKey: 'case_analysis_section', createOnly: true, optional: true })
]);

/**
 * The ids of the elements a problem leads to. One form per page, so the ids
 * are fixed: the problem summary links to them, and the page focuses them.
 */
export const CASE_FORM_FIELD_IDS = Object.freeze({
  title: 'case-editor-title',
  language: 'case-editor-language',
  pdf: 'case-editor-pdf-choose',
  visibility: 'case-editor-visibility',
  // CaseRightsFields' ids, with this prefix.
  sharingPrefix: 'case-editor-sharing',
  rightsStatus: 'case-editor-sharing-rights-status',
  licenseCode: 'case-editor-sharing-license',
  analysisTools: 'case-editor-analysis-tools'
});

/** The id of author `index`'s field (`firstname`, `lastname` or `email`). */
export function authorFieldId(index, field) {
  return `case-editor-author-${index}-${field}`;
}

/** The id of a section's element; its heading's is `${id}-heading`. */
export function caseSectionElementId(sectionId) {
  return `case-editor-section-${sectionId}`;
}

function text(value) {
  return String(value ?? '').trim();
}

function emptyAuthor() {
  return { authorFirstname: '', authorLastname: '', authorEmail: '' };
}

/** The profile's email, under either of its names. */
export function profileEmail(profile) {
  return profile?.email || profile?.mail || '';
}

/**
 * The value of the create form: a private case under the default license,
 * one empty author, no PDF, no material and no analysis.
 * @param {{ languageCode?: string }} [options] - The language to start with.
 */
export function emptyCaseForm({ languageCode = DEFAULT_LANGUAGE_CODE } = {}) {
  return {
    title: '',
    languageCode: languageCode || DEFAULT_LANGUAGE_CODE,
    tags: [],
    pdf: null,
    currentPdfPath: null,
    uploadErrorKey: '',
    videos: [],
    initialVideoIds: [],
    videoFieldErrors: {},
    documents: [],
    initialDocumentKeys: [],
    documentFieldErrors: {},
    authors: [emptyAuthor()],
    isFirstAuthorCurrentUser: false,
    visibility: 'private',
    licenseCode: DEFAULT_CASE_LICENSE,
    attributionText: '',
    rightsStatus: 'own_work',
    licenseNotes: '',
    permissionStatement: '',
    commercialSource: '',
    analysisEnabled: false,
    analysisSelection: {}
  };
}

function authorsOf(caseItem) {
  if (Array.isArray(caseItem?.authors) && caseItem.authors.length > 0) {
    return caseItem.authors.map((author) => ({
      authorFirstname: author.authorFirstname || '',
      authorLastname: author.authorLastname || '',
      authorEmail: author.authorEmail || ''
    }));
  }
  return [{
    authorFirstname: caseItem?.authorFirstname || '',
    authorLastname: caseItem?.authorLastname || '',
    authorEmail: caseItem?.authorEmail || ''
  }];
}

/**
 * The value of the edit form, from GET /cases/:id, as CasesController.loadCase
 * fills it. The first author is the teacher when their email is the profile's.
 * @param {object} caseItem
 * @param {{ profile?: object|null }} [options]
 */
export function caseFormFromCase(caseItem, { profile = null } = {}) {
  const authors = authorsOf(caseItem);
  const videos = caseVideosFromCase(caseItem);
  const documents = caseDocumentsFromCase(caseItem);
  const email = profileEmail(profile);
  return {
    ...emptyCaseForm({ languageCode: caseItem?.languageCode }),
    title: caseItem?.title || '',
    tags: Array.isArray(caseItem?.tags) ? caseItem.tags : [],
    currentPdfPath: caseItem?.pdfPath || null,
    videos,
    initialVideoIds: caseVideoIds(videos),
    documents,
    initialDocumentKeys: caseDocumentKeys(documents),
    authors,
    isFirstAuthorCurrentUser: Boolean(email) && authors[0].authorEmail === email,
    visibility: caseItem?.visibility || 'private',
    licenseCode: caseItem?.licenseCode || DEFAULT_CASE_LICENSE,
    attributionText: caseItem?.attributionText || '',
    rightsStatus: caseItem?.rightsStatus || 'own_work',
    licenseNotes: caseItem?.licenseNotes || '',
    permissionStatement: caseItem?.permissionStatement || '',
    commercialSource: caseItem?.commercialSource || ''
  };
}

/**
 * Whether an activity has used the case (GET /cases/:id's
 * `hasLaunchedDesignActivity`): its content, material and authors are locked,
 * and only its visibility, rights and license can change (epic #1008).
 */
export function isCaseLocked(caseItem) {
  return caseItem?.hasLaunchedDesignActivity === true;
}

// Authors -------------------------------------------------------------------

/** The form with an empty author added at the end. */
export function withAddedAuthor(form) {
  return { ...form, authors: [...form.authors, emptyAuthor()] };
}

/** The form without author `index`; the last author stays. */
export function withoutAuthor(form, index) {
  if (form.authors.length <= 1 || index < 0 || index >= form.authors.length) {
    return form;
  }
  return {
    ...form,
    authors: form.authors.filter((_author, position) => position !== index),
    isFirstAuthorCurrentUser: index === 0 ? false : form.isFirstAuthorCurrentUser
  };
}

/** The form with author `index`'s field (`authorFirstname`, ...) set. */
export function withAuthorField(form, index, field, value) {
  return {
    ...form,
    authors: form.authors.map((author, position) => (position === index ? { ...author, [field]: value } : author))
  };
}

/**
 * "Yo soy el primer autor": on, the first author takes the profile's name
 * and email, and stays so while it is on; off, the fields keep what they hold.
 */
export function withFirstAuthorFromProfile(form, profile, on) {
  if (!on || !profile) {
    return { ...form, isFirstAuthorCurrentUser: false };
  }
  const [, ...others] = form.authors;
  return {
    ...form,
    isFirstAuthorCurrentUser: true,
    authors: [{
      authorFirstname: profile.firstname || '',
      authorLastname: profile.lastname || '',
      authorEmail: profileEmail(profile)
    }, ...others]
  };
}

// The PDF -------------------------------------------------------------------

/**
 * Why a chosen file cannot be the case's PDF, as the case API would refuse
 * it: a translation key, or null for a PDF of at most 5 MB.
 * @param {File|null|undefined} file
 */
export function pdfFileProblemKey(file) {
  if (!file) {
    return null;
  }
  const isPdf = file.type === PDF_MIME_TYPE || (!file.type && /\.pdf$/i.test(file.name ?? ''));
  if (!isPdf) {
    return 'ethical_cases_validation_pdf_type';
  }
  if (Number(file.size) > MAX_CASE_PDF_BYTES) {
    return 'ethical_cases_validation_pdf_too_large';
  }
  return null;
}

/**
 * The form after the teacher chooses (or removes, with null) a file: a PDF
 * the API would take becomes `pdf`; another file leaves `pdf` empty and says
 * why in `uploadErrorKey`.
 */
export function withPdfFile(form, file) {
  const problemKey = pdfFileProblemKey(file);
  return { ...form, pdf: file && !problemKey ? file : null, uploadErrorKey: problemKey ?? '' };
}

const RENDER_STATES = Object.freeze({
  ready: Object.freeze({ status: 'ready', labelKey: 'cases_status_ready' }),
  processing: Object.freeze({ status: 'processing', labelKey: 'cases_status_processing' }),
  failed: Object.freeze({ status: 'pdf-error', labelKey: 'cases_status_pdf_error' })
});

/**
 * The case's stored PDF, for the edit page's PDF section: its URL, its pages,
 * the state of its page images with the Cases page's labels, and its first
 * pages. `documentProcessing` (GET /cases/:id, or a later GET
 * /cases/:id/document-processing) replaces the case's own.
 * @param {object} caseItem
 * @param {{ documentProcessing?: object|null, firstPages?: number }} [options]
 */
export function casePdfState(caseItem, { documentProcessing, firstPages = 3 } = {}) {
  const processing = documentProcessing === undefined ? caseItem?.documentProcessing : documentProcessing;
  const status = processing?.status;
  let state = RENDER_STATES.ready;
  if (status === 'failed') {
    state = RENDER_STATES.failed;
  } else if (status === 'pending' || status === 'processing') {
    state = RENDER_STATES.processing;
  }
  const pageCount = Number(processing?.pageCount);
  const byteCount = Number(processing?.sourceByteCount);
  return {
    ...state,
    pdfUrl: getPdfUrl(caseItem, caseItem?.pdfPath),
    pageCount: Number.isInteger(pageCount) && pageCount > 0 ? pageCount : null,
    byteCount: Number.isFinite(byteCount) && byteCount > 0 ? byteCount : null,
    pages: state === RENDER_STATES.ready ? getRenderedImages(caseItem).slice(0, firstPages) : []
  };
}

/** A file size as "412 KB" or "1.2 MB", in the page's locale. */
export function formatFileSize(bytes, locale) {
  const size = Number(bytes);
  if (!Number.isFinite(size) || size <= 0) {
    return '';
  }
  const language = String(locale || 'en_US').replace('_', '-');
  const format = (value, digits) => new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value);
  if (size < 1024 * 1024) {
    return `${format(Math.max(1, Math.round(size / 1024)), 0)} KB`;
  }
  return `${format(size / (1024 * 1024), 1)} MB`;
}

// Problems ------------------------------------------------------------------

function problem(sectionId, fieldId, labelKey, messageKey, extra = {}) {
  return { id: `${fieldId}:${messageKey}`, sectionId, fieldId, labelKey, messageKey, ...extra };
}

function authorProblems(authors) {
  const problems = [];
  const seenEmails = new Set();
  authors.forEach((author, index) => {
    const number = index + 1;
    const fields = [
      ['firstname', 'authorFirstname', 'author_firstname'],
      ['lastname', 'authorLastname', 'author_lastname'],
      ['email', 'authorEmail', 'case_editor_author_email']
    ];
    for (const [field, name, labelKey] of fields) {
      if (!text(author[name])) {
        problems.push(problem('authors', authorFieldId(index, field), labelKey, 'ethical_cases_validation_required', { authorNumber: number }));
      }
    }
    const email = text(author.authorEmail);
    if (!email) {
      return;
    }
    if (!EMAIL_PATTERN.test(email)) {
      problems.push(problem('authors', authorFieldId(index, 'email'), 'case_editor_author_email', 'ethical_cases_validation_email', { authorNumber: number }));
      return;
    }
    const key = email.toLowerCase();
    if (seenEmails.has(key)) {
      problems.push(problem('authors', authorFieldId(index, 'email'), 'case_editor_author_email',
        'ethical_cases_validation_duplicate_author_email', { authorNumber: number }));
    }
    seenEmails.add(key);
  });
  return problems;
}

const SHARING_FIELD_PROBLEMS = Object.freeze({
  visibility: [CASE_FORM_FIELD_IDS.visibility, 'visibility'],
  rightsStatus: [CASE_FORM_FIELD_IDS.rightsStatus, 'rights_status'],
  licenseCode: [CASE_FORM_FIELD_IDS.licenseCode, 'license']
});

/**
 * What keeps the form from being saved, in the order of the page, each `{
 * id, sectionId, fieldId, labelKey, messageKey, authorNumber? }`: the
 * messages of today's form, with an invalid email called invalid. A locked
 * case is checked for its visibility, rights and license only, which is all
 * it saves.
 * @param {object} form
 * @param {{ mode?: string, locked?: boolean }} [context]
 */
export function caseFormProblems(form, { mode = CASE_FORM_MODES.CREATE, locked = false } = {}) {
  const problems = [];
  if (!locked) {
    if (!text(form.title)) {
      problems.push(problem('content', CASE_FORM_FIELD_IDS.title, 'title', 'ethical_cases_validation_required'));
    }
    if (!form.languageCode) {
      problems.push(problem('content', CASE_FORM_FIELD_IDS.language, 'language', 'ethical_cases_validation_required'));
    }
    if (mode === CASE_FORM_MODES.CREATE && !form.pdf) {
      problems.push(problem('pdf', CASE_FORM_FIELD_IDS.pdf, 'ethical_cases_file', 'ethical_cases_validation_pdf_required'));
    }
    problems.push(...authorProblems(form.authors));
  }
  for (const field of missingSharingFields(form)) {
    const [fieldId, labelKey] = SHARING_FIELD_PROBLEMS[field];
    problems.push(problem('sharing', fieldId, labelKey, 'ethical_cases_validation_required'));
  }
  if (!locked && mode === CASE_FORM_MODES.CREATE && hasMissingCaseAnalysisSelection(form)) {
    problems.push(problem('analyses', CASE_FORM_FIELD_IDS.analysisTools, 'case_analysis_section',
      'case_analysis_validation_select_tool'));
  }
  return problems;
}

/** The message keys of the problems at one element. */
export function problemMessagesAt(problems, fieldId) {
  return problems.filter((entry) => entry.fieldId === fieldId).map((entry) => entry.messageKey);
}

/**
 * The entries of the section index ("En esta página") and of the "Secciones"
 * menu: the sections the page shows, each `{ id, titleKey, required,
 * locked, optional, complete, problemCount }`. `required` marks the
 * sections with a required field (the PDF on creation only); a section that
 * needs content, the PDF included, is complete when it has no problem.
 * `problemCount` counts only the problems shown (after a refused save).
 * @param {object[]} problems - caseFormProblems.
 * @param {{ mode?: string, locked?: boolean, analysisOffered?: boolean,
 *     showProblems?: boolean }} [context]
 */
export function caseFormSections(problems, {
  mode = CASE_FORM_MODES.CREATE,
  locked = false,
  analysisOffered = false,
  showProblems = false
} = {}) {
  const creating = mode === CASE_FORM_MODES.CREATE;
  return CASE_FORM_SECTIONS
    .filter((section) => !section.createOnly || (creating && analysisOffered && !locked))
    .map((section) => {
      const sectionProblems = problems.filter((entry) => entry.sectionId === section.id).length;
      const required = Boolean(section.required) && (!section.requiredOnCreateOnly || creating);
      const isLocked = locked && section.lockable === true;
      return {
        id: section.id,
        titleKey: section.titleKey,
        required,
        locked: isLocked,
        optional: section.optional === true,
        complete: Boolean(section.required) && !isLocked && sectionProblems === 0,
        problemCount: showProblems ? sectionProblems : 0
      };
    });
}

// Saving --------------------------------------------------------------------

function authorPayload(author) {
  return {
    authorFirstname: text(author.authorFirstname),
    authorLastname: text(author.authorLastname),
    authorEmail: text(author.authorEmail)
  };
}

/**
 * The form model casesApi.create and casesApi.update read
 * (createCaseFormData, updateCaseFormData), the AngularJS form's: `title`,
 * `pdf`, `authors`, the sharing and rights fields, `languageCode`, `tags`,
 * `videos` with `initialVideoIds`, `documents` with `initialDocumentKeys`,
 * and `analysisEnabled` with `analysisSelection`, which only creation sends.
 */
export function caseFormData(form) {
  return {
    title: text(form.title),
    pdf: form.pdf ?? null,
    authors: form.authors.map(authorPayload),
    visibility: form.visibility,
    licenseCode: form.licenseCode,
    rightsStatus: form.rightsStatus,
    languageCode: form.languageCode,
    attributionText: form.attributionText,
    licenseNotes: form.licenseNotes,
    permissionStatement: form.permissionStatement,
    commercialSource: form.commercialSource,
    tags: form.tags,
    videos: form.videos,
    initialVideoIds: form.initialVideoIds,
    documents: form.documents,
    initialDocumentKeys: form.initialDocumentKeys,
    analysisEnabled: form.analysisEnabled === true,
    analysisSelection: form.analysisSelection
  };
}

/**
 * What a locked case saves (decision of 2026-12-31, question 7): the fields
 * PATCH /cases/:id/sharing takes (casesApi.updateSharing).
 */
export function caseSharingFields(form) {
  return {
    visibility: form.visibility,
    licenseCode: form.licenseCode,
    attributionText: form.attributionText,
    rightsStatus: form.rightsStatus,
    licenseNotes: form.licenseNotes,
    permissionStatement: form.permissionStatement,
    commercialSource: form.commercialSource
  };
}

// What a save would change, without the page's own state.
function savedShape(form) {
  return JSON.stringify({
    ...caseFormData(form),
    pdf: Boolean(form.pdf),
    tags: (form.tags ?? []).map((tag) => Number(tag.id)),
    videos: caseVideoIds(form.videos),
    initialVideoIds: undefined,
    documents: caseDocumentKeys(form.documents),
    initialDocumentKeys: undefined,
    analysisSelection: selectedCaseAnalysisServiceIds(form).sort()
  });
}

/** Whether `form` would save anything `initialForm` does not hold. */
export function hasCaseFormChanges(initialForm, form) {
  if (!initialForm || !form) {
    return false;
  }
  return savedShape(initialForm) !== savedShape(form);
}

/**
 * The form after a successful save, as the new starting point: no PDF to
 * upload, the saved videos and documents as the lists to compare with, and
 * no message of a refused save.
 */
export function savedCaseForm(form) {
  return {
    ...form,
    pdf: null,
    uploadErrorKey: '',
    initialVideoIds: caseVideoIds(form.videos),
    initialDocumentKeys: caseDocumentKeys(form.documents),
    videoFieldErrors: {},
    documentFieldErrors: {}
  };
}

/**
 * An ApiError in the shape the case form helpers read, as $http rejected a
 * request: `{ status, data: { code, fields } }`. The API client keeps the
 * body in `body` and its code in `code`.
 */
export function helperErrorOf(error) {
  const body = error?.body && typeof error.body === 'object' ? error.body : {};
  return { status: error?.status ?? null, data: { ...body, code: error?.code ?? body.code ?? null } };
}

const UPLOAD_ERROR_KEYS = Object.freeze([
  'ethical_cases_validation_pdf_required',
  'ethical_cases_validation_pdf_type',
  'ethical_cases_validation_pdf_too_large'
]);

function saveErrorKey(refusal) {
  const materialKey = caseVideoSaveErrorKey(refusal)
    ?? caseDocumentSaveErrorKey(refusal)
    ?? caseAnalysisSaveErrorKey(refusal);
  if (materialKey) {
    return materialKey;
  }
  switch (refusal.data.code) {
    case 'CASE_PDF_REQUIRED':
      return 'ethical_cases_validation_pdf_required';
    case 'INVALID_FILE_TYPE':
    case 'UNEXPECTED_FILE_FIELD':
      return 'ethical_cases_validation_pdf_type';
    case 'FILE_TOO_LARGE':
      return 'ethical_cases_validation_pdf_too_large';
    case 'CASE_VALIDATION_FAILED':
      return 'ethical_cases_validation_required';
    default:
      return 'ethical_cases_save_error';
  }
}

/**
 * What a refused save (an ApiError of casesApi.create, update or
 * updateSharing) says, as CasesController did: `messageKey` for the page's
 * notice, `uploadErrorKey` for the PDF section, and the videos and documents
 * the case API refused, by item, for their lists.
 */
export function caseSaveFailure(error) {
  const refusal = helperErrorOf(error);
  const messageKey = refusal.data.code === 'CASE_USED_BY_LAUNCHED_ACTIVITY'
    ? 'case_cannot_delete_used_by_activity'
    : saveErrorKey(refusal);
  return {
    messageKey,
    uploadErrorKey: UPLOAD_ERROR_KEYS.includes(messageKey) ? messageKey : '',
    videoFieldErrors: caseVideoFieldErrorKeys(refusal),
    documentFieldErrors: caseDocumentFieldErrorKeys(refusal)
  };
}

/** The form showing a refused save's marks (caseSaveFailure). */
export function withSaveFailure(form, failure) {
  return {
    ...form,
    uploadErrorKey: failure.uploadErrorKey,
    videoFieldErrors: failure.videoFieldErrors,
    documentFieldErrors: failure.documentFieldErrors
  };
}
