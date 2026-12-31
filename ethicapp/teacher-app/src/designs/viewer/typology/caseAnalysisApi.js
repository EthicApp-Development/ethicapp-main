// The one case analysis read the claim typology panel needs (#1554, epic
// #1505): the case's evidence inventory, whose facts the typology cites
// (GET /cases/:id/analyses/:serviceId, controllers/case-analyses.js). The
// AngularJS panel reads it through CaseAnalysesService.getAnalysis. Only
// the case's creator may read it; the panel then shows the cited ids alone.
import { teacherApi } from '../../../api/teacherApi.js';
import { isPlainObject, okResult, pathSegment, positiveId } from '../../../api/apiAnswers.js';

/**
 * @param {{ get: Function }} api - An API client (createApiClient), such as
 *     the page's `teacherApi`.
 */
export function createCaseAnalysisApi(api) {
  return {
    /** One analysis of the case with its document: `{ status, document, ... }`. */
    async get(caseId, serviceId) {
      const path = `/cases/${positiveId(caseId, 'case')}/analyses/${pathSegment(serviceId, 'service id')}`;
      return okResult(await api.get(path), path, isPlainObject);
    }
  };
}

/** The page's case analysis API, over teacherApi. */
export const caseAnalysisApi = createCaseAnalysisApi(teacherApi);
