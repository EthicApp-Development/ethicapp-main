// The endpoints the dashboard's Caso tab reads (#1530, epic #1502), over the
// teacher app's API client (src/api/apiClient.js). They are what the
// AngularJS dashboard and case view read through
// CasesCatalogService.getCaseById and getCaseDocumentProcessing, with the
// same answers. Protected uploads keep their own authorization: the case's
// PDF and rendered pages are links the browser follows.
import { teacherApi } from '../../api/teacherApi.js';

function invalidAnswer(path) {
  return new Error(`Unexpected answer from ${path}.`);
}

function caseIdOf(caseId) {
  const id = Number(caseId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new TypeError(`Not a case id: ${String(caseId)}`);
  }
  return id;
}

/**
 * @param {{ get: Function }} api - An API client (createApiClient), such as
 *     the page's `teacherApi`.
 */
export function createTabsApi(api) {
  return {
    /**
     * A case with its document and material (GET /cases/:id): `{ id, title,
     * pdfPath, documentProcessing, representations, documentRepresentation,
     * videos, documents, ... }`. Rejects with the 404 of a case the teacher
     * cannot read.
     */
    async caseById(caseId) {
      const path = `/cases/${caseIdOf(caseId)}`;
      const found = (await api.get(path))?.result;
      if (!found || typeof found !== 'object' || Number(found.id) <= 0) {
        throw invalidAnswer(path);
      }
      return found;
    },

    /**
     * Where the rendering of a case's PDF stands (GET
     * /cases/:id/document-processing): `{ status, ... }`, `status` being
     * "pending", "processing", "completed" or "failed", or null without a
     * render job.
     */
    async caseDocumentProcessing(caseId) {
      const path = `/cases/${caseIdOf(caseId)}/document-processing`;
      const result = (await api.get(path))?.result;
      if (!result || typeof result !== 'object') {
        throw invalidAnswer(path);
      }
      return result.documentProcessing ?? null;
    }
  };
}

/** The page's tabs API, over teacherApi. */
export const tabsApi = createTabsApi(teacherApi);
