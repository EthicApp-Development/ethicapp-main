// Fixtures of the case form's tests (#1607): GET /cases/:id and its
// material, the form's options, files and refusals.
import { vi } from 'vitest';
import { ApiError, API_ERROR_KINDS } from '../../../api/apiError.js';
import { MATERIAL_SUPPORT } from '../useCaseFormOptions.js';

export const LANGUAGES = Object.freeze([
  { code: 'es_CL', native_name: 'Español (Chile)' },
  { code: 'en_US', native_name: 'English (US)' }
]);

export const LICENSES = Object.freeze([
  { code: 'CC-BY-NC-SA-4.0', name: 'CC BY-NC-SA 4.0' },
  { code: 'CC-BY-4.0', name: 'CC BY 4.0' },
  { code: 'ALL_RIGHTS_RESERVED', name: 'All rights reserved' },
  { code: 'COMMERCIAL_LICENSE', name: 'Commercial license' },
  { code: 'USED_WITH_PERMISSION', name: 'Used with permission' }
]);

export const PROFILE = Object.freeze({ firstname: 'Ada', lastname: 'Lovelace', email: 'ada@example.com' });

export const ANALYSIS_SERVICES = Object.freeze([
  {
    id: 'case-evaluation',
    ui: { translations: { en_US: { label: 'Case evaluation', description: 'Reviews the case.' } } },
    descriptor: { usesLlm: true }
  },
  { id: 'topic-listing', descriptor: { name: 'Topic listing' } }
]);

/** A YouTube id of eleven characters, from a number. */
export function youtubeId(number) {
  return `video${String(number).padStart(6, '0')}`;
}

/** A video of GET /cases/:id. */
export function caseVideo(number, metadata = {}) {
  return {
    youtubeVideoId: youtubeId(number),
    position: number,
    url: `https://www.youtube.com/watch?v=${youtubeId(number)}`,
    metadata: { title: `Video ${number}`, durationSeconds: 125, channelTitle: 'Channel', availability: 'available', ...metadata }
  };
}

/** A Google Docs file id, from a number. */
export function googleDocumentId(number) {
  return `doc${String(number).padStart(30, '0')}`;
}

/** A document of GET /cases/:id. */
export function caseDocument(number, availability = {}) {
  const id = googleDocumentId(number);
  return {
    kind: 'drive_file',
    product: 'document',
    id,
    resourceKey: null,
    position: number,
    url: `https://docs.google.com/document/d/${id}/preview`,
    availability: { status: 'available', name: `Document ${number}`, mimeType: null, modifiedTime: null, ...availability }
  };
}

/** A case of GET /cases/:id, with its PDF rendered into three pages. */
export function caseFixture(overrides = {}) {
  return {
    id: 42,
    title: 'Sebastián and the leaked test',
    pdfPath: '/uploads/cases/42/case.pdf',
    visibility: 'private',
    licenseCode: 'CC-BY-4.0',
    attributionText: 'Written for the course.',
    rightsStatus: 'own_work',
    licenseNotes: '',
    permissionStatement: '',
    commercialSource: '',
    languageCode: 'es_CL',
    hasLaunchedDesignActivity: false,
    authors: [
      { authorFirstname: 'Ada', authorLastname: 'Lovelace', authorEmail: 'ada@example.com' },
      { authorFirstname: 'Ana', authorLastname: 'Rojas', authorEmail: 'ana.rojas@example.com' }
    ],
    tags: [{ id: 7, label: 'Academic integrity' }],
    videos: [caseVideo(1), caseVideo(2)],
    documents: [caseDocument(1)],
    publicDesigns: [],
    documentProcessing: { status: 'completed', pageCount: 3, sourceByteCount: 421888 },
    representations: [
      { rel: 'content', mediaType: 'application/pdf', href: '/uploads/cases/42/case.pdf' },
      ...[1, 2, 3].map((page) => ({
        rel: 'rendered-image',
        mediaType: 'image/png',
        href: `/uploads/cases/42/rendered/page-${page}.png`,
        sequenceNumber: page,
        pageNumber: page
      }))
    ],
    ...overrides
  };
}

/** A File of `size` bytes. */
export function testFile(name = 'case.pdf', type = 'application/pdf', size = 2048) {
  const file = new File(['%PDF-1.4'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

/** A refusal of the API client. */
export function apiRefusal(status, code, body = {}) {
  return new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status, code, body: { status: 'error', code, ...body } });
}

/** The form's options, as useCaseFormOptions gives them once loaded. */
export function formOptions(overrides = {}) {
  return {
    languages: LANGUAGES,
    licenses: LICENSES,
    profile: PROFILE,
    videoSupport: MATERIAL_SUPPORT.ENABLED,
    documentSupport: MATERIAL_SUPPORT.ENABLED,
    analysisServices: [],
    ready: true,
    ...overrides
  };
}

/** Fake APIs for the form: previews and the tag search. */
export function fakeServices() {
  return {
    casesApi: { previewVideo: vi.fn(), previewDocument: vi.fn() },
    tagsApi: { search: vi.fn(async () => []) }
  };
}
