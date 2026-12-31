// @vitest-environment node
// The cases client (#1602): every request the AngularJS CasesCatalogService
// sends, with the same paths, queries and bodies, the multipart bodies of
// create and edit, a failed request and an answer the client does not
// expect.
import { describe, expect, it } from 'vitest';
import { API_ERROR_KINDS, ApiError } from '../../../api/apiError.js';
import { fakeServer, rejectionOf } from '../../../designs/api/__tests__/apiTestSupport.js';
import {
  CASE_SEARCH_MIN_LENGTH,
  createCaseFormData,
  createCasesApi,
  updateCaseFormData
} from '../casesApi.js';

const ok = (result) => [200, { status: 'ok', result }];

// The case form's value, as the AngularJS form model holds it.
function caseData(overrides = {}) {
  return {
    title: 'Privacidad en apps de salud',
    authors: [{ authorFirstname: 'Ana', authorLastname: 'Rojas', authorEmail: 'ana@example.org' }],
    visibility: 'public',
    licenseCode: 'CC-BY-4.0',
    rightsStatus: 'open_license',
    languageCode: 'en_US',
    attributionText: 'Ana Rojas',
    licenseNotes: '',
    permissionStatement: '',
    commercialSource: '',
    tags: [{ id: 3, label: 'Salud' }, { id: 8, label: 'Datos' }],
    videos: [{ youtubeVideoId: 'dQw4w9WgXcQ' }, { youtubeVideoId: 'M7lc1UVf-VE' }],
    initialVideoIds: [],
    documents: [{ kind: 'document', id: 'doc-1', url: 'https://docs.google.com/document/d/doc-1/edit' }],
    initialDocumentKeys: [],
    ...overrides
  };
}

const PDF = new File(['%PDF-1.7'], 'caso.pdf', { type: 'application/pdf' });

// The multipart fields of a FormData, in order, files by name.
function fields(formData) {
  return [...formData.entries()].map(([name, value]) => [name, value instanceof File ? `file:${value.name}` : value]);
}

function sentFormData(server, index = 0) {
  const [url, init] = server.fetch.mock.calls[index];
  return { url, method: init.method, headers: init.headers, body: init.body };
}

describe('the lists', () => {
  it('reads the own, shared and archived cases with the AngularJS scopes', async () => {
    const server = fakeServer(ok([{ id: 1 }]), ok([{ id: 2 }]), ok([{ id: 3 }]));
    const api = createCasesApi(server.client);

    await expect(api.own()).resolves.toEqual([{ id: 1 }]);
    await expect(api.shared()).resolves.toEqual([{ id: 2 }]);
    await expect(api.archived()).resolves.toEqual([{ id: 3 }]);
    expect(server.requests()).toEqual([
      { method: 'GET', url: '/cases', body: undefined },
      { method: 'GET', url: '/cases?scope=public', body: undefined },
      { method: 'GET', url: '/cases?scope=archived', body: undefined }
    ]);
  });

  it('searches cases from two characters on', async () => {
    const server = fakeServer(ok([{ id: 4 }]));
    const api = createCasesApi(server.client);

    expect(CASE_SEARCH_MIN_LENGTH).toBe(2);
    await expect(api.search(' a ')).resolves.toEqual([]);
    await expect(api.search(' ana ')).resolves.toEqual([{ id: 4 }]);
    expect(server.requests().map((request) => request.url)).toEqual(['/cases/search?q=ana']);
  });

  it('rejects a list that is not one', async () => {
    const server = fakeServer(ok({ id: 1 }));

    const error = await rejectionOf(createCasesApi(server.client).own());

    expect(error).not.toBeInstanceOf(ApiError);
    expect(error.message).toBe('Unexpected answer from /cases.');
  });
});

describe('a case', () => {
  it('reads a case, its uses, its document processing and the licenses', async () => {
    const uses = { ownDesigns: [{ id: 9, title: 'D', archived: false }], activityCount: 0 };
    const processing = { caseId: 4, caseUuid: 'c-4', documentProcessing: { status: 'processing' } };
    const licenses = [{ code: 'CC-BY-4.0', name: 'CC BY 4.0' }];
    const server = fakeServer(ok({ id: 4, title: 'Caso' }), ok(uses), ok(processing), ok(licenses));
    const api = createCasesApi(server.client);

    await expect(api.byId(4)).resolves.toEqual({ id: 4, title: 'Caso' });
    await expect(api.uses('4')).resolves.toEqual(uses);
    await expect(api.documentProcessing(4)).resolves.toEqual(processing);
    await expect(api.licenses()).resolves.toEqual(licenses);
    expect(server.requests()).toEqual([
      { method: 'GET', url: '/cases/4', body: undefined },
      { method: 'GET', url: '/cases/4/uses', body: undefined },
      { method: 'GET', url: '/cases/4/document-processing', body: undefined },
      { method: 'GET', url: '/licenses', body: undefined }
    ]);
  });

  it('rejects the 404 of a case the teacher may not read with the client\'s ApiError', async () => {
    const server = fakeServer([404, { status: 'err', message: 'Case not found.', code: 'CASE_NOT_FOUND' }]);

    const error = await rejectionOf(createCasesApi(server.client).uses(4));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, code: 'CASE_NOT_FOUND', kind: API_ERROR_KINDS.APPLICATION });
  });

  it('throws before any request for an id that is not one', async () => {
    const server = fakeServer();
    const api = createCasesApi(server.client);

    await expect(api.byId('4/uses')).rejects.toThrow(TypeError);
    await expect(api.remove(0)).rejects.toThrow(TypeError);
    expect(server.fetch).not.toHaveBeenCalled();
  });
});

describe('videos and documents', () => {
  it('reads whether the installation supports them, as `{ enabled }`', async () => {
    const server = fakeServer([200, { enabled: true }], [200, { enabled: 'yes' }]);
    const api = createCasesApi(server.client);

    await expect(api.videoSupport()).resolves.toEqual({ enabled: true });
    await expect(api.documentSupport()).resolves.toEqual({ enabled: false });
    expect(server.requests().map((request) => request.url)).toEqual(['/cases/videos/support', '/cases/documents/support']);
  });

  it('rejects a support answer it does not expect', async () => {
    const server = fakeServer([200, ['enabled']]);

    const error = await rejectionOf(createCasesApi(server.client).videoSupport());

    expect(error.message).toBe('Unexpected answer from /cases/videos/support.');
  });

  it('previews a pasted URL with the AngularJS body', async () => {
    const video = { youtubeVideoId: 'dQw4w9WgXcQ', url: 'https://youtu.be/dQw4w9WgXcQ', metadata: {}, availability: {} };
    const document = { kind: 'document', id: 'doc-1', url: 'https://docs.google.com/document/d/doc-1/edit', name: 'Doc' };
    const server = fakeServer([200, video], [200, document]);
    const api = createCasesApi(server.client);

    await expect(api.previewVideo('https://youtu.be/dQw4w9WgXcQ')).resolves.toEqual(video);
    await expect(api.previewDocument('https://docs.google.com/document/d/doc-1/edit')).resolves.toEqual(document);
    expect(server.requests()).toEqual([
      { method: 'POST', url: '/cases/videos/preview', body: { url: 'https://youtu.be/dQw4w9WgXcQ' } },
      { method: 'POST', url: '/cases/documents/preview', body: { url: 'https://docs.google.com/document/d/doc-1/edit' } }
    ]);
  });

  it('rejects a failed preview with its code', async () => {
    const server = fakeServer([422, { status: 'err', code: 'private', message: 'The video is private.' }]);

    const error = await rejectionOf(createCasesApi(server.client).previewVideo('https://youtu.be/x'));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 422, code: 'private' });
  });
});

describe('create and edit', () => {
  it('creates a case with a multipart body: the PDF, the videos, the documents and the analyses', async () => {
    const created = { id: 12, title: 'Privacidad en apps de salud' };
    const server = fakeServer([201, { status: 'ok', result: created }]);
    const data = caseData({ pdf: PDF, analysisEnabled: true, analysisSelection: { 'case-evaluation': true, mock: false } });

    await expect(createCasesApi(server.client).create(data)).resolves.toEqual(created);

    const sent = sentFormData(server);
    expect(sent).toMatchObject({ url: '/cases', method: 'POST' });
    expect(sent.body).toBeInstanceOf(FormData);
    // The browser sets the multipart boundary, as $http does with
    // `Content-Type: undefined`.
    expect(sent.headers['Content-Type']).toBeUndefined();
    expect(fields(sent.body)).toEqual([
      ['title', 'Privacidad en apps de salud'],
      ['pdf', 'file:caso.pdf'],
      ['authors', JSON.stringify(data.authors)],
      ['visibility', 'public'],
      ['license_code', 'CC-BY-4.0'],
      ['rights_status', 'open_license'],
      ['language_code', 'en_US'],
      ['attribution_text', 'Ana Rojas'],
      ['license_notes', ''],
      ['permission_statement', ''],
      ['commercial_source', ''],
      ['tag_ids', '[3,8]'],
      ['videos', '["dQw4w9WgXcQ","M7lc1UVf-VE"]'],
      ['documents', '["https://docs.google.com/document/d/doc-1/edit"]'],
      ['analysisServiceIds', '["case-evaluation"]']
    ]);
  });

  it('sends the AngularJS defaults for empty fields, and no videos, documents or analyses when there are none', () => {
    const body = createCaseFormData({ title: 'Caso', pdf: PDF });

    expect(fields(body)).toEqual([
      ['title', 'Caso'],
      ['pdf', 'file:caso.pdf'],
      ['authors', '[]'],
      ['visibility', 'private'],
      ['license_code', 'CC-BY-NC-SA-4.0'],
      ['rights_status', 'own_work'],
      ['language_code', 'es_CL'],
      ['attribution_text', ''],
      ['license_notes', ''],
      ['permission_statement', ''],
      ['commercial_source', ''],
      ['tag_ids', '[]']
    ]);
  });

  it('saves a case with a multipart body: videos and documents only when they changed, a new PDF last, no analyses', async () => {
    const saved = { id: 12, visibility: 'public' };
    const server = fakeServer(ok(saved));
    const data = caseData({
      pdf: PDF,
      initialVideoIds: ['dQw4w9WgXcQ'],
      initialDocumentKeys: ['document:doc-1'],
      analysisEnabled: true,
      analysisSelection: { mock: true }
    });

    await expect(createCasesApi(server.client).update(12, data)).resolves.toEqual(saved);

    const sent = sentFormData(server);
    expect(sent).toMatchObject({ url: '/cases/12', method: 'PATCH' });
    const names = fields(sent.body).map(([name]) => name);
    expect(names).toEqual([
      'title', 'authors', 'visibility', 'license_code', 'rights_status', 'language_code',
      'attribution_text', 'license_notes', 'permission_statement', 'commercial_source', 'tag_ids',
      'videos', 'pdf'
    ]);
    expect(sent.body.get('videos')).toBe('["dQw4w9WgXcQ","M7lc1UVf-VE"]');
  });

  it('keeps the PDF, the videos and the documents out of an edit that does not change them', () => {
    const body = updateCaseFormData(caseData({
      initialVideoIds: ['dQw4w9WgXcQ', 'M7lc1UVf-VE'],
      initialDocumentKeys: ['document:doc-1']
    }));

    expect(body.has('pdf')).toBe(false);
    expect(body.has('videos')).toBe(false);
    expect(body.has('documents')).toBe(false);
  });

  it('sends an emptied list of videos, so the case loses them', () => {
    const body = updateCaseFormData(caseData({ videos: [], initialVideoIds: ['dQw4w9WgXcQ'] }));

    expect(body.get('videos')).toBe('[]');
  });

  it('rejects a refused save with its code', async () => {
    const server = fakeServer([409, {
      status: 'err',
      message: 'This case cannot be modified because it is associated with a design used by an activity.',
      code: 'CASE_USED_BY_LAUNCHED_ACTIVITY'
    }]);

    const error = await rejectionOf(createCasesApi(server.client).update(12, caseData()));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'CASE_USED_BY_LAUNCHED_ACTIVITY' });
  });

  it('rejects a created case it does not expect', async () => {
    const server = fakeServer([201, { status: 'ok' }]);

    const error = await rejectionOf(createCasesApi(server.client).create(caseData({ pdf: PDF })));

    expect(error.message).toBe('Unexpected answer from /cases.');
  });
});

describe('the case\'s actions', () => {
  it('deletes, imports, duplicates, archives and restores with the AngularJS bodies', async () => {
    const server = fakeServer(
      [200, { status: 'ok', message: 'Case deleted.' }],
      [201, { status: 'ok', result: { id: 30, title: 'Copia' } }],
      [201, { status: 'ok', result: { id: 31, title: 'Copia 2' } }],
      ok({ id: 5, archived: true }),
      ok({ id: 5, archived: false })
    );
    const api = createCasesApi(server.client);

    await expect(api.remove(4)).resolves.toBeUndefined();
    await expect(api.importCase(7)).resolves.toEqual({ id: 30, title: 'Copia' });
    await expect(api.duplicate(5)).resolves.toEqual({ id: 31, title: 'Copia 2' });
    await expect(api.setArchived(5, true)).resolves.toEqual({ id: 5, archived: true });
    await expect(api.setArchived(5, 'no')).resolves.toEqual({ id: 5, archived: false });
    expect(server.requests()).toEqual([
      { method: 'DELETE', url: '/cases/4', body: undefined },
      { method: 'POST', url: '/cases/7/import', body: undefined },
      { method: 'POST', url: '/cases/5/duplicate', body: undefined },
      { method: 'PATCH', url: '/cases/5/archive', body: { archived: true } },
      { method: 'PATCH', url: '/cases/5/archive', body: { archived: false } }
    ]);
  });

  it('rejects a refused delete with its code', async () => {
    const server = fakeServer([409, {
      status: 'err',
      message: 'This case cannot be deleted because designs of other teachers use it.',
      code: 'CASE_USED_BY_OTHER_TEACHERS'
    }]);

    const error = await rejectionOf(createCasesApi(server.client).remove(4));

    expect(error).toMatchObject({ status: 409, code: 'CASE_USED_BY_OTHER_TEACHERS' });
  });

  it('rejects an import refused because the case stopped being shared as forbidden', async () => {
    const server = fakeServer([403, { status: 'err', code: 'CASE_NOT_IMPORTABLE', message: 'Not importable.' }]);

    const error = await rejectionOf(createCasesApi(server.client).importCase(7));

    expect(error).toMatchObject({ status: 403, code: 'CASE_NOT_IMPORTABLE', kind: API_ERROR_KINDS.FORBIDDEN });
  });

  it('rejects an archive answer it does not expect', async () => {
    const server = fakeServer(ok({ id: 5 }));

    const error = await rejectionOf(createCasesApi(server.client).setArchived(5, true));

    expect(error.message).toBe('Unexpected answer from /cases/5/archive.');
  });
});

describe('visibility and sharing', () => {
  it('makes a case private and resolves the designs that became private', async () => {
    const result = {
      id: 4, visibility: 'private', public: false, licenseCode: 'CC-BY-4.0',
      affectedDesignIds: [21, 22], designsKeepingAccess: 1
    };
    const server = fakeServer(ok(result));

    await expect(createCasesApi(server.client).updateVisibility(4, 'private')).resolves.toEqual(result);
    expect(server.requests()).toEqual([{ method: 'PATCH', url: '/cases/4/visibility', body: { visibility: 'private' } }]);
  });

  it('saves only the sharing fields given', async () => {
    const server = fakeServer(ok({ id: 4, visibility: 'public', affectedDesignIds: [] }));

    await expect(createCasesApi(server.client).updateSharing(4, { visibility: 'public', licenseCode: 'CC-BY-4.0', other: 'x' }))
      .resolves.toMatchObject({ visibility: 'public' });
    expect(server.requests()).toEqual([
      { method: 'PATCH', url: '/cases/4/sharing', body: { visibility: 'public', licenseCode: 'CC-BY-4.0' } }
    ]);
  });
});
