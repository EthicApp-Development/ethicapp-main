// The case endpoints (#1602, epic #1504): the client the cases pages, the
// designs area and the profile's takeout import share, over the teacher
// app's API client (src/api/apiClient.js). It moved here from
// src/designs/api/ (#1552, epic #1505), which used it to pick, read and
// publish a design's case, and it ports what the AngularJS
// CasesCatalogService (services/cases-catalog.service.js) sends, request for
// request, with the same paths, queries and bodies
// (ethicapp/backend/controllers/cases.js, case-videos.js, case-documents.js
// and designs.js for GET /licenses).
//
// Methods resolve the useful part of the answer. A refused request rejects
// with the client's ApiError (its `status`, `code` and `kind`); an answer of
// another shape rejects with an Error; an id that is not one throws a
// TypeError before any request.
//
// The AngularJS service also kept the three lists, reloaded them after every
// change and broadcast the designs a save made private on $rootScope. Here
// nothing is cached: the page loads what it shows again, and reads the
// designs made private from the answer (model/caseVisibility.js).
import { caseAnalysisServiceIdsPayload } from '@ethicapp/teacher-helpers/case-analysis-options.js';
import { caseDocumentsPayload } from '@ethicapp/teacher-helpers/case-documents-form.js';
import { caseVideosPayload } from '@ethicapp/teacher-helpers/case-videos-form.js';
import { teacherApi } from '../../api/teacherApi.js';
import { invalidAnswer, isPlainObject, okResult, positiveId } from '../../api/apiAnswers.js';

/** The shortest query GET /cases/search answers with cases. */
export const CASE_SEARCH_MIN_LENGTH = 2;

/** The lists GET /cases answers, by its `scope`. */
export const CASE_LIST_SCOPES = Object.freeze({
  // The teacher's own cases, not archived (no `scope`).
  OWN: null,
  // The cases other teachers share, not archived: "Shared by others".
  SHARED: 'public',
  // The teacher's archived cases.
  ARCHIVED: 'archived'
});

// The sharing fields PATCH /cases/:id/sharing reads; a field left out keeps
// the case's value.
const SHARING_FIELDS = Object.freeze([
  'visibility',
  'licenseCode',
  'attributionText',
  'rightsStatus',
  'licenseNotes',
  'permissionStatement',
  'commercialSource'
]);

// The defaults the AngularJS service sends for an empty field.
const DEFAULT_VISIBILITY = 'private';
const DEFAULT_LICENSE_CODE = 'CC-BY-NC-SA-4.0';
const DEFAULT_RIGHTS_STATUS = 'own_work';
const DEFAULT_LANGUAGE_CODE = 'es_CL';

function casePath(caseId) {
  return `/cases/${positiveId(caseId, 'case')}`;
}

/**
 * Appends the fields create and edit share, in the AngularJS service's order
 * (appendCaseSharingFields): the authors, the sharing and rights fields, the
 * language and the tags, then `videos` and `documents` only when their list
 * changed, since the case API keeps a case's videos (#781) and documents
 * (#792) when the field is absent.
 */
function appendCaseFields(formData, caseData) {
  formData.append('authors', JSON.stringify(caseData.authors || []));
  formData.append('visibility', caseData.visibility || DEFAULT_VISIBILITY);
  formData.append('license_code', caseData.licenseCode || DEFAULT_LICENSE_CODE);
  formData.append('rights_status', caseData.rightsStatus || DEFAULT_RIGHTS_STATUS);
  formData.append('language_code', caseData.languageCode || DEFAULT_LANGUAGE_CODE);
  formData.append('attribution_text', caseData.attributionText || '');
  formData.append('license_notes', caseData.licenseNotes || '');
  formData.append('permission_statement', caseData.permissionStatement || '');
  formData.append('commercial_source', caseData.commercialSource || '');
  formData.append('tag_ids', JSON.stringify((caseData.tags || []).map((tag) => tag.id)));

  const videoIds = caseVideosPayload(caseData.videos, caseData.initialVideoIds);
  if (videoIds) {
    formData.append('videos', JSON.stringify(videoIds));
  }
  const documentUrls = caseDocumentsPayload(caseData.documents, caseData.initialDocumentKeys);
  if (documentUrls) {
    formData.append('documents', JSON.stringify(documentUrls));
  }
}

/**
 * The multipart body of POST /cases, as CasesCatalogService.createCase
 * builds it: `title`, the `pdf`, the shared fields, and the AI analyses
 * chosen for the case (`analysisServiceIds`, #650), which only creation
 * sends.
 *
 * `caseData` is the case form's value: `title`, `pdf` (a File), `authors`
 * (`{ authorFirstname, authorLastname, authorEmail }`), `visibility`,
 * `licenseCode`, `rightsStatus`, `languageCode`, `attributionText`,
 * `licenseNotes`, `permissionStatement`, `commercialSource`, `tags` (`{ id
 * }`), `videos` and `initialVideoIds` (case-videos-form.js), `documents`
 * and `initialDocumentKeys` (case-documents-form.js), and
 * `analysisEnabled` and `analysisSelection` (case-analysis-options.js).
 * @param {object} caseData
 * @returns {FormData}
 */
export function createCaseFormData(caseData) {
  const formData = new FormData();
  formData.append('title', caseData.title);
  formData.append('pdf', caseData.pdf);
  appendCaseFields(formData, caseData);
  const analysisServiceIds = caseAnalysisServiceIdsPayload(caseData);
  if (analysisServiceIds) {
    formData.append('analysisServiceIds', analysisServiceIds);
  }
  return formData;
}

/**
 * The multipart body of PATCH /cases/:id, as CasesCatalogService.updateCase
 * builds it: `title`, the shared fields, and a new `pdf` only when one was
 * chosen. `caseData` as for createCaseFormData; the analyses are not sent.
 * @param {object} caseData
 * @returns {FormData}
 */
export function updateCaseFormData(caseData) {
  const formData = new FormData();
  formData.append('title', caseData.title);
  appendCaseFields(formData, caseData);
  if (caseData.pdf) {
    formData.append('pdf', caseData.pdf);
  }
  return formData;
}

// `{ enabled }` of GET /cases/videos/support and /cases/documents/support,
// which answer without the `{ status, result }` envelope.
function supportOf(body, path) {
  if (!isPlainObject(body)) {
    throw invalidAnswer(path);
  }
  return { enabled: body.enabled === true };
}

// A preview answer, also without the envelope.
function previewOf(body, path) {
  if (!isPlainObject(body)) {
    throw invalidAnswer(path);
  }
  return body;
}

/**
 * @param {{ get: Function, post: Function, patch: Function, delete: Function }} api
 *     An API client (createApiClient), such as the page's `teacherApi`.
 */
export function createCasesApi(api) {
  async function list(scope) {
    const query = scope ? { scope } : undefined;
    return okResult(await api.get('/cases', { query }), '/cases', Array.isArray);
  }

  return {
    /**
     * The teacher's own cases, not archived (GET /cases), with their
     * `usage`, `documentProcessing`, sharing fields, authors, tags, videos
     * and documents.
     * @returns {Promise<object[]>}
     */
    async own() {
      return list(CASE_LIST_SCOPES.OWN);
    },

    /**
     * The cases other teachers share, not archived (GET
     * /cases?scope=public), for "Shared by others". They carry no `usage`:
     * other teachers' use of a case is reported only to its author.
     * @returns {Promise<object[]>}
     */
    async shared() {
      return list(CASE_LIST_SCOPES.SHARED);
    },

    /**
     * The teacher's archived cases (GET /cases?scope=archived), each with
     * its `caseUuid`. The takeout import's summary links an imported case
     * to the Archived tab when it is one of them (#1582).
     * @returns {Promise<object[]>}
     */
    async archived() {
      return list(CASE_LIST_SCOPES.ARCHIVED);
    },

    /**
     * The cases a design may be pointed at whose title or authors match
     * (GET /cases/search): the teacher's own and the public ones, not
     * archived, at most 20, most recently updated first. A query shorter
     * than two characters resolves an empty list without a request.
     * @param {string} query
     * @returns {Promise<object[]>}
     */
    async search(query) {
      const q = String(query ?? '').trim();
      if (q.length < CASE_SEARCH_MIN_LENGTH) {
        return [];
      }
      return okResult(await api.get('/cases/search', { query: { q } }), '/cases/search', Array.isArray);
    },

    /**
     * A case with its document and material (GET /cases/:id). Rejects with
     * the 404 of a case the teacher may not read.
     */
    async byId(caseId) {
      const path = casePath(caseId);
      return okResult(await api.get(path), path, isPlainObject);
    },

    /**
     * The designs that use a case (GET /cases/:id/uses, #1012): `{
     * ownDesigns, activityCount }`, the teacher's own designs as `{ id,
     * title, archived }`, and for the case's author also
     * `otherDesignCount`, `otherTeacherCount` and `designsKeepingAccess`.
     * Rejects with the 404 CASE_NOT_FOUND of a case the teacher cannot read.
     */
    async uses(caseId) {
      const path = `${casePath(caseId)}/uses`;
      return okResult(await api.get(path), path, isPlainObject);
    },

    /**
     * The state of the case's PDF rendering (GET
     * /cases/:id/document-processing): `{ caseId, caseUuid,
     * documentProcessing }`, polled while the pages are being rendered.
     */
    async documentProcessing(caseId) {
      const path = `${casePath(caseId)}/document-processing`;
      return okResult(await api.get(path), path, isPlainObject);
    },

    /**
     * The licenses a case may carry (GET /licenses): `{ code, name, url,
     * allows_derivatives, requires_attribution, share_alike, non_commercial
     * }`, by code. The designs area reads the same list
     * (designsApi.licenses).
     * @returns {Promise<object[]>}
     */
    async licenses() {
      return okResult(await api.get('/licenses'), '/licenses', Array.isArray);
    },

    /**
     * Whether this installation can look videos up on YouTube (GET
     * /cases/videos/support, #780): `{ enabled }`. The AngularJS service
     * read it once per page load; here the caller keeps it.
     * @returns {Promise<{ enabled: boolean }>}
     */
    async videoSupport() {
      return supportOf(await api.get('/cases/videos/support'), '/cases/videos/support');
    },

    /**
     * A pasted YouTube URL's preview (POST /cases/videos/preview with `{ url
     * }`, #780): `{ youtubeVideoId, url, metadata, availability }`. A failed
     * lookup rejects with its ApiError, whose `code` (invalid_url,
     * not_found, private, not_embeddable, not_configured, unavailable,
     * throttled) names the message (case-videos-form.js).
     */
    async previewVideo(url) {
      return previewOf(await api.post('/cases/videos/preview', { url }), '/cases/videos/preview');
    },

    /**
     * Whether this installation can check Google documents (GET
     * /cases/documents/support, #791): `{ enabled }`.
     * @returns {Promise<{ enabled: boolean }>}
     */
    async documentSupport() {
      return supportOf(await api.get('/cases/documents/support'), '/cases/documents/support');
    },

    /**
     * A pasted Google document URL's preview (POST /cases/documents/preview
     * with `{ url }`, #791): `{ kind, product, id, resourceKey, url, name,
     * mimeType, modifiedTime }`. A failed check rejects with its ApiError,
     * whose `code` names the message (case-documents-form.js).
     */
    async previewDocument(url) {
      return previewOf(await api.post('/cases/documents/preview', { url }), '/cases/documents/preview');
    },

    /**
     * Creates a case (POST /cases, multipart; createCaseFormData). Resolves
     * the new case with its material and render job (201). Refusals carry
     * their `code`: CASE_VALIDATION_FAILED, CASE_PDF_REQUIRED, and the
     * video, document and analysis codes of the case form's helpers.
     * @param {object} caseData
     */
    async create(caseData) {
      return okResult(await api.post('/cases', createCaseFormData(caseData)), '/cases', isPlainObject);
    },

    /**
     * Saves a case (PATCH /cases/:id, multipart; updateCaseFormData).
     * Resolves the saved case, with `affectedDesignIds` and
     * `designsKeepingAccess` when the save made it private
     * (model/caseVisibility.js). 409 CASE_USED_BY_LAUNCHED_ACTIVITY when an
     * activity used it and its content changed.
     * @param {number} caseId
     * @param {object} caseData
     */
    async update(caseId, caseData) {
      const path = casePath(caseId);
      return okResult(await api.patch(path, updateCaseFormData(caseData)), path, isPlainObject);
    },

    /**
     * Deletes the teacher's case (DELETE /cases/:id). Refusals carry their
     * `code`: CASE_NOT_FOUND (404), CASE_USED_BY_LAUNCHED_ACTIVITY and
     * CASE_USED_BY_OTHER_TEACHERS (409), which model/caseNotices.js reads.
     * @returns {Promise<void>}
     */
    async remove(caseId) {
      const path = casePath(caseId);
      okResult(await api.delete(path), path, () => true);
    },

    /**
     * Shares the teacher's case or makes it private (PATCH
     * /cases/:id/visibility with `{ visibility }`), as the library's sharing
     * switch does. Resolves `{ id, visibility, public, licenseCode,
     * affectedDesignIds, designsKeepingAccess }`: making a case private
     * makes its public designs private too (model/caseVisibility.js).
     * @param {number} caseId
     * @param {"public"|"private"} visibility
     */
    async updateVisibility(caseId, visibility) {
      const path = `${casePath(caseId)}/visibility`;
      return okResult(await api.patch(path, { visibility }), path, isPlainObject);
    },

    /**
     * Saves the teacher's case's visibility, license and rights (PATCH
     * /cases/:id/sharing), as the case publication dialog of the designs
     * page does before publishing a design (#1009). Only the fields given
     * are sent. Resolves `{ id, visibility, public, licenseCode,
     * attributionText, rightsStatus, licenseNotes, permissionStatement,
     * commercialSource, affectedDesignIds, designsKeepingAccess }`:
     * making a case private makes its designs private too.
     * @param {number} caseId
     * @param {{ visibility?: string, licenseCode?: string,
     *     attributionText?: string, rightsStatus?: string,
     *     licenseNotes?: string, permissionStatement?: string,
     *     commercialSource?: string }} sharing
     */
    async updateSharing(caseId, sharing = {}) {
      const path = `${casePath(caseId)}/sharing`;
      const body = Object.fromEntries(SHARING_FIELDS
        .filter((field) => sharing[field] !== undefined)
        .map((field) => [field, sharing[field]]));
      return okResult(await api.patch(path, body), path, isPlainObject);
    },

    /**
     * Imports another teacher's shared case (POST /cases/:id/import, no
     * body): resolves the teacher's new private, editable copy (201). 403
     * CASE_NOT_IMPORTABLE when the case stopped being shared.
     */
    async importCase(caseId) {
      const path = `${casePath(caseId)}/import`;
      return okResult(await api.post(path), path, isPlainObject);
    },

    /**
     * Duplicates the teacher's case (POST /cases/:id/duplicate, no body):
     * resolves the copy (201).
     */
    async duplicate(caseId) {
      const path = `${casePath(caseId)}/duplicate`;
      return okResult(await api.post(path), path, isPlainObject);
    },

    /**
     * Archives (`archived` true) or restores (false) the teacher's case
     * (PATCH /cases/:id/archive with `{ archived }`). Resolves `{ id,
     * archived }`, the flag the server stored.
     * @returns {Promise<{ id: number, archived: boolean }>}
     */
    async setArchived(caseId, archived) {
      const path = `${casePath(caseId)}/archive`;
      const body = await api.patch(path, { archived: archived === true });
      const result = okResult(body, path, (value) => isPlainObject(value) && typeof value.archived === 'boolean');
      return { id: Number(result.id), archived: result.archived };
    }
  };
}

/** The pages' cases API, over teacherApi. */
export const casesApi = createCasesApi(teacherApi);
