// The teacher's activities, which the designs library counts by design for
// its status column and launch order (#1552, epic #1505): GET /activities
// (ethicapp/backend/controllers/activities/activities-teacher.js). The
// AngularJS designs page reads them through ActivityCatalogService and passes
// them to helpers/design-status.js. The library works without them: a
// design in use is still told by the list's `inUse`.
import { teacherApi } from '../../api/teacherApi.js';
import { invalidAnswer } from './apiAnswers.js';

/**
 * @param {{ get: Function }} api - An API client (createApiClient), such as
 *     the page's `teacherApi`.
 */
export function createActivitiesApi(api) {
  return {
    /**
     * The teacher's activities, each with its design's id and title
     * (`designId`, `designTitle`) and its launch `time`, not the design's
     * document (#1055).
     * @returns {Promise<object[]>}
     */
    async list() {
      const body = await api.get('/activities');
      if (body?.status !== 'ok' || !Array.isArray(body.activities)) {
        throw invalidAnswer('/activities');
      }
      return body.activities;
    }
  };
}

/** The page's activities API, over teacherApi. */
export const activitiesApi = createActivitiesApi(teacherApi);
