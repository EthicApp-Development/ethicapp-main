import { describe, expect, it } from 'vitest';
import { createCaseFormData, updateCaseFormData } from '../../api/casesApi.js';
import {
  CASE_FORM_FIELD_IDS,
  MAX_CASE_PDF_BYTES,
  authorFieldId,
  caseFormData,
  caseFormFromCase,
  caseFormProblems,
  caseFormSections,
  casePdfState,
  caseSaveFailure,
  caseSharingFields,
  emptyCaseForm,
  formatFileSize,
  hasCaseFormChanges,
  isCaseLocked,
  pdfFileProblemKey,
  problemMessagesAt,
  savedCaseForm,
  withAddedAuthor,
  withAuthorField,
  withFirstAuthorFromProfile,
  withPdfFile,
  withSaveFailure,
  withoutAuthor
} from '../caseForm.js';
import {
  PROFILE,
  apiRefusal,
  caseDocument,
  caseFixture,
  caseVideo,
  googleDocumentId,
  testFile,
  youtubeId
} from './editorFixtures.js';

// A create form with everything a new case needs.
function completeForm(overrides = {}) {
  return {
    ...emptyCaseForm(),
    title: 'A case',
    pdf: testFile(),
    authors: [{ authorFirstname: 'Ada', authorLastname: 'Lovelace', authorEmail: 'ada@example.com' }],
    ...overrides
  };
}

function messages(form, context) {
  return caseFormProblems(form, context).map((problem) => [problem.fieldId, problem.messageKey]);
}

describe('the case form value', () => {
  it('starts a new case private, under the default license, with one empty author', () => {
    const form = emptyCaseForm({ languageCode: 'en_US' });

    expect(form).toMatchObject({
      title: '',
      languageCode: 'en_US',
      visibility: 'private',
      licenseCode: 'CC-BY-NC-SA-4.0',
      rightsStatus: 'own_work',
      pdf: null,
      videos: [],
      documents: [],
      analysisEnabled: false,
      authors: [{ authorFirstname: '', authorLastname: '', authorEmail: '' }]
    });
    expect(emptyCaseForm().languageCode).toBe('es_CL');
  });

  it('fills the edit form from GET /cases/:id, with its videos and documents as the lists to compare with', () => {
    // The videos in the order of their `position`.
    const form = caseFormFromCase(caseFixture({ videos: [caseVideo(2), caseVideo(1)] }), { profile: PROFILE });

    expect(form).toMatchObject({
      title: 'Sebastián and the leaked test',
      languageCode: 'es_CL',
      licenseCode: 'CC-BY-4.0',
      attributionText: 'Written for the course.',
      currentPdfPath: '/uploads/cases/42/case.pdf',
      isFirstAuthorCurrentUser: true,
      tags: [{ id: 7, label: 'Academic integrity' }]
    });
    expect(form.videos.map((video) => video.youtubeVideoId)).toEqual([youtubeId(1), youtubeId(2)]);
    expect(form.initialVideoIds).toEqual([youtubeId(1), youtubeId(2)]);
    expect(form.initialDocumentKeys).toEqual([`drive_file:${googleDocumentId(1)}`]);
    expect(form.authors).toHaveLength(2);
  });

  it('reads the legacy author of a case without an authors list, and the teacher only by email', () => {
    const form = caseFormFromCase({
      title: 'Old',
      authorFirstname: 'Grace',
      authorLastname: 'Hopper',
      authorEmail: 'grace@example.com'
    }, { profile: PROFILE });

    expect(form.authors).toEqual([{ authorFirstname: 'Grace', authorLastname: 'Hopper', authorEmail: 'grace@example.com' }]);
    expect(form.isFirstAuthorCurrentUser).toBe(false);
    expect(caseFormFromCase(caseFixture()).isFirstAuthorCurrentUser).toBe(false);
  });

  it('locks a case an activity has used', () => {
    expect(isCaseLocked(caseFixture({ hasLaunchedDesignActivity: true }))).toBe(true);
    expect(isCaseLocked(caseFixture())).toBe(false);
    expect(isCaseLocked(null)).toBe(false);
  });

  it('adds and removes authors, keeping one', () => {
    const one = emptyCaseForm();
    const two = withAuthorField(withAddedAuthor(one), 1, 'authorEmail', 'b@example.com');

    expect(two.authors).toHaveLength(2);
    expect(two.authors[1].authorEmail).toBe('b@example.com');
    expect(withoutAuthor(two, 1).authors).toHaveLength(1);
    expect(withoutAuthor(one, 0)).toBe(one);
  });

  it('fills the first author from the profile, and keeps the fields when turned off', () => {
    const on = withFirstAuthorFromProfile(withAddedAuthor(emptyCaseForm()), { ...PROFILE, email: '', mail: 'ada@mail.example.com' }, true);

    expect(on.isFirstAuthorCurrentUser).toBe(true);
    expect(on.authors[0]).toEqual({ authorFirstname: 'Ada', authorLastname: 'Lovelace', authorEmail: 'ada@mail.example.com' });
    expect(on.authors).toHaveLength(2);
    const off = withFirstAuthorFromProfile(on, PROFILE, false);
    expect(off.isFirstAuthorCurrentUser).toBe(false);
    expect(off.authors[0].authorFirstname).toBe('Ada');
    expect(withoutAuthor(on, 0).isFirstAuthorCurrentUser).toBe(false);
  });
});

describe('the case PDF', () => {
  it('takes a PDF of at most 5 MB, and says why it refuses another file', () => {
    expect(pdfFileProblemKey(testFile('case.pdf', 'application/pdf', MAX_CASE_PDF_BYTES))).toBeNull();
    expect(pdfFileProblemKey(testFile('notes.docx', 'application/msword'))).toBe('ethical_cases_validation_pdf_type');
    expect(pdfFileProblemKey(testFile('big.pdf', 'application/pdf', MAX_CASE_PDF_BYTES + 1)))
      .toBe('ethical_cases_validation_pdf_too_large');
    expect(pdfFileProblemKey(testFile('untyped.pdf', ''))).toBeNull();

    const refused = withPdfFile(emptyCaseForm(), testFile('notes.txt', 'text/plain'));
    expect(refused).toMatchObject({ pdf: null, uploadErrorKey: 'ethical_cases_validation_pdf_type' });
    const chosen = withPdfFile(refused, testFile());
    expect(chosen.pdf.name).toBe('case.pdf');
    expect(chosen.uploadErrorKey).toBe('');
  });

  it('describes the stored PDF with its render state and first pages', () => {
    const ready = casePdfState(caseFixture());
    expect(ready).toMatchObject({
      status: 'ready',
      labelKey: 'cases_status_ready',
      pdfUrl: '/uploads/cases/42/case.pdf',
      pageCount: 3,
      byteCount: 421888
    });
    expect(ready.pages.map((page) => page.src)).toEqual([1, 2, 3].map((page) => `/uploads/cases/42/rendered/page-${page}.png`));
    expect(casePdfState(caseFixture(), { firstPages: 2 }).pages).toHaveLength(2);

    const processing = casePdfState(caseFixture(), { documentProcessing: { status: 'pending', pageCount: null } });
    expect(processing).toMatchObject({ status: 'processing', labelKey: 'cases_status_processing', pageCount: null, pages: [] });
    expect(casePdfState(caseFixture({ documentProcessing: { status: 'failed' } })))
      .toMatchObject({ status: 'pdf-error', labelKey: 'cases_status_pdf_error' });
    // A case without a render job shows its PDF as ready.
    expect(casePdfState(caseFixture({ documentProcessing: null, representations: [] })))
      .toMatchObject({ status: 'ready', pdfUrl: '/uploads/cases/42/case.pdf', pages: [] });
  });

  it('formats a file size', () => {
    expect(formatFileSize(421888, 'en_US')).toBe('412 KB');
    expect(formatFileSize(1572864, 'es_CL')).toBe('1,5 MB');
    expect(formatFileSize(0, 'en_US')).toBe('');
  });
});

describe('the problems that keep a case from being saved', () => {
  it('names each missing field of an empty create form, in the order of the page', () => {
    expect(messages(emptyCaseForm())).toEqual([
      [CASE_FORM_FIELD_IDS.title, 'ethical_cases_validation_required'],
      [CASE_FORM_FIELD_IDS.pdf, 'ethical_cases_validation_pdf_required'],
      [authorFieldId(0, 'firstname'), 'ethical_cases_validation_required'],
      [authorFieldId(0, 'lastname'), 'ethical_cases_validation_required'],
      [authorFieldId(0, 'email'), 'ethical_cases_validation_required']
    ]);
    expect(messages(completeForm())).toEqual([]);
  });

  it('calls a title of spaces missing, and a missing language', () => {
    expect(messages(completeForm({ title: '   ', languageCode: '' }))).toEqual([
      [CASE_FORM_FIELD_IDS.title, 'ethical_cases_validation_required'],
      [CASE_FORM_FIELD_IDS.language, 'ethical_cases_validation_required']
    ]);
  });

  it('calls an email without "@" or without a domain invalid, not missing', () => {
    for (const email of ['not an email', 'ada@localhost', 'ada@']) {
      const form = completeForm({ authors: [{ authorFirstname: 'Ada', authorLastname: 'L', authorEmail: email }] });
      expect(messages(form), email).toEqual([[authorFieldId(0, 'email'), 'ethical_cases_validation_email']]);
    }
  });

  it('marks an email the authors repeat, whatever its case, at the repeat', () => {
    const form = completeForm({
      authors: [
        { authorFirstname: 'Ada', authorLastname: 'L', authorEmail: 'same@example.com' },
        { authorFirstname: 'Charles', authorLastname: 'B', authorEmail: ' SAME@example.com ' }
      ]
    });

    expect(messages(form)).toEqual([[authorFieldId(1, 'email'), 'ethical_cases_validation_duplicate_author_email']]);
    expect(caseFormProblems(form)[0]).toMatchObject({ sectionId: 'authors', authorNumber: 2, labelKey: 'case_editor_author_email' });
  });

  it('does not require a PDF on edit', () => {
    expect(messages(completeForm({ pdf: null }), { mode: 'edit' })).toEqual([]);
  });

  it('requires the sharing fields', () => {
    expect(messages(completeForm({ visibility: '', rightsStatus: '', licenseCode: '' }))).toEqual([
      [CASE_FORM_FIELD_IDS.visibility, 'ethical_cases_validation_required'],
      [CASE_FORM_FIELD_IDS.rightsStatus, 'ethical_cases_validation_required'],
      [CASE_FORM_FIELD_IDS.licenseCode, 'ethical_cases_validation_required']
    ]);
  });

  it('requires a service once the analysis is turned on, on creation only', () => {
    const form = completeForm({ analysisEnabled: true, analysisSelection: { 'topic-listing': false } });

    expect(messages(form)).toEqual([[CASE_FORM_FIELD_IDS.analysisTools, 'case_analysis_validation_select_tool']]);
    expect(messages({ ...form, analysisSelection: { 'topic-listing': true } })).toEqual([]);
    expect(messages(form, { mode: 'edit' })).toEqual([]);
  });

  it('checks only the sharing fields of a locked case, which is all it saves', () => {
    const form = { ...emptyCaseForm(), licenseCode: '' };

    expect(messages(form, { mode: 'edit', locked: true }))
      .toEqual([[CASE_FORM_FIELD_IDS.licenseCode, 'ethical_cases_validation_required']]);
  });

  it('gives the messages at one field', () => {
    const problems = caseFormProblems(emptyCaseForm());
    expect(problemMessagesAt(problems, CASE_FORM_FIELD_IDS.title)).toEqual(['ethical_cases_validation_required']);
    expect(problemMessagesAt(problems, CASE_FORM_FIELD_IDS.visibility)).toEqual([]);
  });
});

describe('the section index', () => {
  it('lists the sections in the decided order, analyses only when offered on creation', () => {
    const ids = (context) => caseFormSections([], context).map((section) => section.id);

    expect(ids({ analysisOffered: true })).toEqual(['content', 'pdf', 'videos', 'documents', 'authors', 'sharing', 'analyses']);
    expect(ids({ analysisOffered: false })).toEqual(['content', 'pdf', 'videos', 'documents', 'authors', 'sharing']);
    expect(ids({ mode: 'edit', analysisOffered: true })).not.toContain('analyses');
  });

  it('marks complete, problem, locked and optional sections', () => {
    const problems = caseFormProblems(completeForm({ title: '' }));
    const byId = (context) => Object.fromEntries(
      caseFormSections(problems, context).map((section) => [section.id, section])
    );

    const hidden = byId({ analysisOffered: true });
    expect(hidden.content).toMatchObject({ required: true, complete: false, problemCount: 0 });
    expect(hidden.pdf).toMatchObject({ required: true, complete: true });
    expect(hidden.videos).toMatchObject({ required: false, complete: false });
    expect(hidden.analyses).toMatchObject({ optional: true });
    expect(byId({ showProblems: true }).content.problemCount).toBe(1);

    // The stored PDF of an edited case is complete, though not required.
    expect(byId({ mode: 'edit' }).pdf).toMatchObject({ required: false, complete: true });

    const locked = byId({ mode: 'edit', locked: true });
    expect(locked.pdf).toMatchObject({ required: false, locked: true, complete: false });
    expect(locked.authors.locked).toBe(true);
    expect(locked.sharing.locked).toBe(false);
  });
});

describe('saving the form', () => {
  it('gives the form model casesApi.create reads, as createCaseFormData sends it', () => {
    const pdf = testFile();
    const form = completeForm({
      title: '  A case  ',
      pdf,
      tags: [{ id: 3, label: 'Privacy' }],
      authors: [{ authorFirstname: ' Ada ', authorLastname: 'Lovelace', authorEmail: 'ada@example.com ' }],
      videos: [caseVideo(1)].map((video) => ({ youtubeVideoId: video.youtubeVideoId, url: video.url, metadata: null })),
      documents: [caseDocument(1)],
      analysisEnabled: true,
      analysisSelection: { 'topic-listing': true, 'case-evaluation': false },
      uploadErrorKey: 'ethical_cases_validation_pdf_type'
    });
    const data = caseFormData(form);

    expect(Object.keys(data).sort()).toEqual([
      'analysisEnabled', 'analysisSelection', 'attributionText', 'authors', 'commercialSource', 'documents',
      'initialDocumentKeys', 'initialVideoIds', 'languageCode', 'licenseCode', 'licenseNotes', 'pdf',
      'permissionStatement', 'rightsStatus', 'tags', 'title', 'videos', 'visibility'
    ]);
    expect(data).toMatchObject({
      title: 'A case',
      pdf,
      authors: [{ authorFirstname: 'Ada', authorLastname: 'Lovelace', authorEmail: 'ada@example.com' }]
    });

    const body = createCaseFormData(data);
    expect(body.get('title')).toBe('A case');
    expect(body.get('pdf')).toBeInstanceOf(File);
    expect(JSON.parse(body.get('tag_ids'))).toEqual([3]);
    expect(JSON.parse(body.get('videos'))).toEqual([youtubeId(1)]);
    expect(JSON.parse(body.get('documents'))).toEqual([caseDocument(1).url]);
    expect(JSON.parse(body.get('analysisServiceIds'))).toEqual(['topic-listing']);
  });

  it('sends an edited case\'s videos and documents only when their lists changed', () => {
    const form = caseFormFromCase(caseFixture());
    const unchanged = updateCaseFormData(caseFormData(form));
    expect(unchanged.has('videos')).toBe(false);
    expect(unchanged.has('documents')).toBe(false);
    expect(unchanged.has('pdf')).toBe(false);

    const reordered = { ...form, videos: [...form.videos].reverse(), documents: [] };
    const body = updateCaseFormData(caseFormData(reordered));
    expect(JSON.parse(body.get('videos'))).toEqual([youtubeId(2), youtubeId(1)]);
    expect(JSON.parse(body.get('documents'))).toEqual([]);
  });

  it('gives a locked case the fields PATCH /cases/:id/sharing takes', () => {
    const form = { ...caseFormFromCase(caseFixture()), visibility: 'public', licenseNotes: 'Notes' };

    expect(caseSharingFields(form)).toEqual({
      visibility: 'public',
      licenseCode: 'CC-BY-4.0',
      attributionText: 'Written for the course.',
      rightsStatus: 'own_work',
      licenseNotes: 'Notes',
      permissionStatement: '',
      commercialSource: ''
    });
  });

  it('tells what a save would change, and what it would not', () => {
    const initial = caseFormFromCase(caseFixture());

    expect(hasCaseFormChanges(initial, { ...initial })).toBe(false);
    expect(hasCaseFormChanges(initial, { ...initial, videoFieldErrors: { x: 'y' }, uploadErrorKey: 'z' })).toBe(false);
    expect(hasCaseFormChanges(initial, { ...initial, title: 'Other' })).toBe(true);
    expect(hasCaseFormChanges(initial, { ...initial, pdf: testFile() })).toBe(true);
    expect(hasCaseFormChanges(initial, { ...initial, videos: [...initial.videos].reverse() })).toBe(true);
    expect(hasCaseFormChanges(initial, { ...initial, tags: [] })).toBe(true);
    expect(hasCaseFormChanges(null, initial)).toBe(false);
  });

  it('takes a saved form as the new starting point', () => {
    const form = {
      ...caseFormFromCase(caseFixture()),
      pdf: testFile(),
      videos: [caseVideo(3)],
      videoFieldErrors: { x: 'case_videos_error_private' }
    };
    const saved = savedCaseForm(form);

    expect(saved).toMatchObject({ pdf: null, initialVideoIds: [youtubeId(3)], videoFieldErrors: {} });
    expect(hasCaseFormChanges(saved, saved)).toBe(false);
  });

  it('reads a refused save as CasesController did', () => {
    expect(caseSaveFailure(apiRefusal(400, 'FILE_TOO_LARGE'))).toMatchObject({
      messageKey: 'ethical_cases_validation_pdf_too_large',
      uploadErrorKey: 'ethical_cases_validation_pdf_too_large'
    });
    expect(caseSaveFailure(apiRefusal(400, 'CASE_VALIDATION_FAILED')))
      .toMatchObject({ messageKey: 'ethical_cases_validation_required', uploadErrorKey: '' });
    expect(caseSaveFailure(apiRefusal(409, 'CASE_USED_BY_LAUNCHED_ACTIVITY')).messageKey)
      .toBe('case_cannot_delete_used_by_activity');
    expect(caseSaveFailure(new Error('network')).messageKey).toBe('ethical_cases_save_error');

    const videos = caseSaveFailure(apiRefusal(422, 'CASE_VIDEOS_REJECTED', { fields: { [youtubeId(1)]: 'private' } }));
    expect(videos).toMatchObject({
      messageKey: 'case_videos_save_rejected',
      videoFieldErrors: { [youtubeId(1)]: 'case_videos_error_private' }
    });
    const documentUrl = `https://docs.google.com/document/d/${googleDocumentId(1)}/edit`;
    const documents = caseSaveFailure(apiRefusal(422, 'CASE_DOCUMENTS_REJECTED', { fields: { [documentUrl]: 'not_public' } }));
    expect(documents.documentFieldErrors).toEqual({ [`drive_file:${googleDocumentId(1)}`]: 'case_documents_error_not_public' });
    expect(caseSaveFailure(apiRefusal(400, 'CASE_ANALYSIS_SERVICE_INVALID')).messageKey).toBe('case_analysis_save_invalid');

    const marked = withSaveFailure(emptyCaseForm(), videos);
    expect(marked.videoFieldErrors).toEqual(videos.videoFieldErrors);
  });
});
