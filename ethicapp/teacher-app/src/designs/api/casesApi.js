// The case endpoints the designs area calls (#1552, epic #1505): picking a
// design's case, reading it, and publishing it before its design
// (ethicapp/backend/controllers/cases.js). The AngularJS pages call the same
// routes through CasesCatalogService (services/cases-catalog.service.js).
import { teacherApi } from '../../api/teacherApi.js';
import { isPlainObject, okResult, positiveId } from '../../api/apiAnswers.js';

/** The shortest query GET /cases/search answers with cases. */
export const CASE_SEARCH_MIN_LENGTH = 2;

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

/**
 * @param {{ get: Function, patch: Function }} api - An API client
 *     (createApiClient), such as the page's `teacherApi`.
 */
export function createCasesApi(api) {
  return {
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
      const path = `/cases/${positiveId(caseId, 'case')}`;
      return okResult(await api.get(path), path, isPlainObject);
    },

    /**
     * The teacher's archived cases (GET /cases?scope=archived), each with
     * its `caseUuid`, as CasesCatalogService.loadArchivedCases reads them.
     * The takeout import's summary links an imported case to the Archived
     * tab when it is one of them (#1582).
     * @returns {Promise<object[]>}
     */
    async archived() {
      return okResult(await api.get('/cases', { query: { scope: 'archived' } }), '/cases', Array.isArray);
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
      const path = `/cases/${positiveId(caseId, 'case')}/sharing`;
      const body = Object.fromEntries(SHARING_FIELDS
        .filter((field) => sharing[field] !== undefined)
        .map((field) => [field, sharing[field]]));
      return okResult(await api.patch(path, body), path, isPlainObject);
    }
  };
}

/** The page's cases API, over teacherApi. */
export const casesApi = createCasesApi(teacherApi);
