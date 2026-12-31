// The analyses chosen for a case (#1602, epic #1504): the routes of
// ethicapp/backend/controllers/case-analyses.js, which only the case's
// creator may call; any other case answers 404. A port of the AngularJS
// CaseAnalysesService (services/case-analyses.service.js), request for
// request, for the case view's analysis tabs (sub-issue 05) and the design
// viewer's claim typology, which reads the case's evidence inventory (#1554).
//
// Methods resolve the useful part of the answer. A refused request rejects
// with the client's ApiError (its `status`, `code` and `kind`); an answer of
// another shape rejects with an Error; an id that is not one throws a
// TypeError before any request.
import { teacherApi } from '../../api/teacherApi.js';
import { isApiError } from '../../api/apiError.js';
import { isPlainObject, okResult, pathSegment, positiveId } from '../../api/apiAnswers.js';

/** What a generation request came to (`generate`). */
export const CASE_ANALYSIS_GENERATE_OUTCOMES = Object.freeze({
  ACCEPTED: 'accepted',
  BUSY: 'busy',
  DISABLED: 'disabled'
});

// The refusals the AngularJS service resolves instead of rejecting.
const ANALYSIS_NOT_FOUND = 'CASE_ANALYSIS_NOT_FOUND';
const SERVICE_DISABLED = 'CASE_ANALYSIS_SERVICE_DISABLED';

function analysesPath(caseId) {
  return `/cases/${positiveId(caseId, 'case')}/analyses`;
}

function analysisPath(caseId, serviceId) {
  return `${analysesPath(caseId)}/${pathSegment(serviceId, 'service id')}`;
}

function refusalStatus(error) {
  return isApiError(error) ? error.status : null;
}

// The list answers of GET and POST /cases/:id/analyses: an array, else none.
function analysesOf(body, path) {
  const result = okResult(body, path);
  return Array.isArray(result) ? result : [];
}

/**
 * @param {{ get: Function, post: Function, put: Function, delete: Function }} api
 *     An API client (createApiClient), such as the page's `teacherApi`.
 */
export function createCaseAnalysesApi(api) {
  return {
    /**
     * The services chosen for the case with their status, `ui` and
     * `usable`, without documents (GET /cases/:id/analyses). Resolves [] when
     * the teacher may not read the case's analyses (403, 404), as the
     * AngularJS service does: the case view then shows no analysis tab.
     * @returns {Promise<object[]>}
     */
    async list(caseId) {
      const path = analysesPath(caseId);
      try {
        return analysesOf(await api.get(path), path);
      } catch (error) {
        const status = refusalStatus(error);
        if (status === 403 || status === 404) {
          return [];
        }
        throw error;
      }
    },

    /**
     * Adds services to the case's choice (POST /cases/:id/analyses with
     * `{ serviceIds }`, #1039). Resolves the case's analyses, as `list`
     * gives them, the new ones reserved for their first generation. 400
     * CASE_ANALYSIS_SERVICE_INVALID when a service is no longer allowed.
     * @param {number} caseId
     * @param {string[]} serviceIds
     * @returns {Promise<object[]>}
     */
    async add(caseId, serviceIds) {
      const path = analysesPath(caseId);
      return analysesOf(await api.post(path, { serviceIds }), path);
    },

    /**
     * One analysis with its document (GET /cases/:id/analyses/:serviceId):
     * `{ serviceId, status, document, ... }`.
     */
    async get(caseId, serviceId) {
      const path = analysisPath(caseId, serviceId);
      return okResult(await api.get(path), path, isPlainObject);
    },

    /**
     * Requests a new generation (POST
     * /cases/:id/analyses/:serviceId/generate). Resolves `{ outcome,
     * analysis }`: "accepted" with the reserved analysis (202), "busy" when a
     * generation is already in flight (409), or "disabled" when the service
     * is not usable (503 CASE_ANALYSIS_SERVICE_DISABLED). Other failures
     * reject.
     * @returns {Promise<{ outcome: string, analysis: object|null }>}
     */
    async generate(caseId, serviceId) {
      const path = `${analysisPath(caseId, serviceId)}/generate`;
      let body;
      try {
        body = await api.post(path);
      } catch (error) {
        const status = refusalStatus(error);
        if (status === 409) {
          return { outcome: CASE_ANALYSIS_GENERATE_OUTCOMES.BUSY, analysis: null };
        }
        if (status === 503 && error.code === SERVICE_DISABLED) {
          return { outcome: CASE_ANALYSIS_GENERATE_OUTCOMES.DISABLED, analysis: null };
        }
        throw error;
      }
      return {
        outcome: CASE_ANALYSIS_GENERATE_OUTCOMES.ACCEPTED,
        analysis: okResult(body, path, isPlainObject)
      };
    },

    /**
     * Removes a service from the case's choice, with its result and the
     * teacher's edits (DELETE /cases/:id/analyses/:serviceId, #1040). A 404
     * CASE_ANALYSIS_NOT_FOUND means it was removed already, for example
     * from another tab, so it resolves too.
     * @returns {Promise<void>}
     */
    async remove(caseId, serviceId) {
      const path = analysisPath(caseId, serviceId);
      try {
        await api.delete(path);
      } catch (error) {
        if (refusalStatus(error) === 404 && error.code === ANALYSIS_NOT_FOUND) {
          return;
        }
        throw error;
      }
    },

    /**
     * Stores a teacher's edit of an analysis (PUT
     * /cases/:id/analyses/:serviceId with `{ document }`), validated by the
     * service's adapter. Resolves the analysis with its document. Rejects
     * on 400 (the body's `details`), 405 and 409.
     */
    async save(caseId, serviceId, document) {
      const path = analysisPath(caseId, serviceId);
      return okResult(await api.put(path, { document }), path, isPlainObject);
    }
  };
}

/** The pages' case analyses API, over teacherApi. */
export const caseAnalysesApi = createCaseAnalysesApi(teacherApi);
