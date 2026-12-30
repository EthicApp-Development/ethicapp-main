// The analyses of a design (#1552, epic #1505): the routes of
// ethicapp/backend/controllers/design-analyses.js, which only the design's
// creator may call; any other design answers 404. A port of the AngularJS
// DesignAnalysesService (services/design-analyses.service.js), except that
// generate() rejects with the refusal instead of resolving an outcome:
// designRefusalOf() reads DESIGN_ANALYSIS_PROCESSING,
// DESIGN_ANALYSIS_NOT_APPLICABLE, DESIGN_CHANGED (409) and
// DESIGN_ANALYSIS_SERVICE_DISABLED (503).
import { teacherApi } from '../../api/teacherApi.js';
import { isApiError } from '../../api/apiError.js';
import { isPlainObject, okResult, pathSegment, positiveId } from '../../api/apiAnswers.js';

function analysesPath(designId) {
  return `/designs/${positiveId(designId, 'design')}/analyses`;
}

function analysisPath(designId, serviceId) {
  return `${analysesPath(designId)}/${pathSegment(serviceId, 'service id')}`;
}

/**
 * @param {{ get: Function, post: Function, put: Function }} api - An API
 *     client (createApiClient), such as the page's `teacherApi`.
 */
export function createDesignAnalysesApi(api) {
  return {
    /**
     * The analyses stored for the design, without their documents (GET
     * /designs/:id/analyses): `{ serviceId, status, stale, documentSchema,
     * errorCode, errorMessage, requestedAt, generatedAt, reviewedAt,
     * updatedAt }`.
     */
    async list(designId) {
      const path = analysesPath(designId);
      return okResult(await api.get(path), path, Array.isArray);
    },

    /**
     * One analysis with what the viewer renders next to it (GET
     * /designs/:id/analyses/:serviceId): `{ analysis, units, unitsReason,
     * producerUsable, tutorModes, tutorPhases }`, `analysis` (with its
     * document) being null while the service has produced nothing. Resolves
     * null when the service does not analyse designs or the teacher may not
     * read the design's analyses (403, 404), as the AngularJS client does.
     */
    async get(designId, serviceId) {
      const path = analysisPath(designId, serviceId);
      try {
        return okResult(await api.get(path), path, isPlainObject);
      } catch (error) {
        if (isApiError(error) && (error.status === 403 || error.status === 404)) {
          return null;
        }
        throw error;
      }
    },

    /**
     * Saves the teacher's review of an analysis (PUT
     * /designs/:id/analyses/:serviceId). Resolves the analysis with its
     * document. DESIGN_ANALYSIS_DOCUMENT_INVALID for a document the service's
     * schema refuses, DESIGN_ANALYSIS_PROCESSING while one is generated.
     */
    async save(designId, serviceId, document) {
      const path = analysisPath(designId, serviceId);
      return okResult(await api.put(path, { document }), path, isPlainObject);
    },

    /**
     * Requests a new generation (POST
     * /designs/:id/analyses/:serviceId/generate). Resolves the reserved
     * analysis (202).
     */
    async generate(designId, serviceId) {
      const path = `${analysisPath(designId, serviceId)}/generate`;
      return okResult(await api.post(path), path, isPlainObject);
    }
  };
}

/** The page's design analyses API, over teacherApi. */
export const designAnalysesApi = createDesignAnalysesApi(teacherApi);
