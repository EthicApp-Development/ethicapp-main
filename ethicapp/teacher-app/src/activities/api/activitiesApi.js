// The teacher's activities (#1578, epic #1503): the client the Activities
// page, the launch wizard, the reports page and the home share, over the
// teacher app's API client (src/api/apiClient.js). It ports what the
// AngularJS ActivityCatalogService and ActivityReportsService send
// (ethicapp/frontend/assets/js/services/), request for request:
//
// - GET /activities, the list (controllers/activities/activities-teacher.js);
// - POST /sessions then POST /activities, the launch, with the same bodies;
// - PATCH /activities/:id/archive, archiving and restoring;
// - GET /activity/:id/reports, the item types with a responses report
//   (controllers/activities/reports.js).
//
// Methods resolve the useful part of the answer. A refused request rejects
// with the client's ApiError (its `status`, `code` and `kind`); an answer of
// another shape rejects with an Error. The AngularJS catalog answered an
// empty list when GET /activities failed; here the page decides what a
// failure shows.
import { launchSessionFields } from '@ethicapp/teacher-helpers/listed-design.js';
import { reportItemTypes, reportsUrl } from '@ethicapp/teacher-helpers/activity-report-downloads.js';
import { teacherApi } from '../../api/teacherApi.js';
import { invalidAnswer, isPlainObject, okResult, positiveId } from '../../designs/api/apiAnswers.js';

/** The request of a launch that failed: POST /sessions, then POST /activities. */
export const LAUNCH_STAGES = Object.freeze({
  SESSION: 'session',
  ACTIVITY: 'activity'
});

/**
 * A failed launch (#972), as the AngularJS LaunchActivityError: which
 * request failed (`stage`), its HTTP `status` (null without a response or
 * for an answer of another shape) and the server's error `code`, if any.
 * `sessionId` is the session POST /sessions created when the activity
 * request failed, null otherwise: that session stays behind, as it does
 * today. `cause` is the ApiError or Error the request rejected with.
 */
export class LaunchActivityError extends Error {
  constructor(stage, cause, { sessionId = null } = {}) {
    super(`Failed to launch the activity (${stage}).`, { cause });
    this.name = 'LaunchActivityError';
    this.stage = stage;
    this.status = Number.isInteger(cause?.status) && cause.status > 0 ? cause.status : null;
    this.code = typeof cause?.code === 'string' && cause.code ? cause.code : null;
    this.sessionId = sessionId;
  }
}

export function isLaunchActivityError(error) {
  return error instanceof LaunchActivityError;
}

/**
 * The body of POST /activities: `aiServices` only when it is false (the
 * design's AI services turned off, #970), and `timeMode` only when given
 * ("soft", "hard" or "none", #1109; the server stores "none" without it).
 */
export function activityLaunchBody(sessionId, designId, { aiServices, timeMode } = {}) {
  const body = { sessionId, designId };
  if (aiServices === false) {
    body.aiServices = false;
  }
  if (typeof timeMode === 'string') {
    body.timeMode = timeMode;
  }
  return body;
}

/**
 * @param {{ get: Function, post: Function, patch: Function }} api - An API
 *     client (createApiClient), such as the page's `teacherApi`.
 */
export function createActivitiesApi(api) {
  return {
    /**
     * The teacher's activities, as GET /activities lists them: `sessionId`,
     * `name`, `description`, `time`, `code`, `archived`, `status`,
     * `designId`, `designTitle`, `currentPhase`, `phaseCount`,
     * `participantCount`, `aiServicesEnabled`, `timeMode`, `finishedAt`,
     * and `caseId` and `caseTitle` when the design has a case.
     * @returns {Promise<object[]>}
     */
    async list() {
      const body = await api.get('/activities');
      if (body?.status !== 'ok' || !Array.isArray(body.activities)) {
        throw invalidAnswer('/activities');
      }
      return body.activities;
    },

    /**
     * Launches an activity from `design`, a design as GET /designs/:id
     * answers it, in two requests, as the AngularJS catalog does: POST
     * /sessions with the design's title and type, `description` as given
     * (the caller trims it, as the wizard does) and an empty
     * `additionalConfig`; then POST /activities with the session and the
     * design (activityLaunchBody).
     *
     * Resolves `{ sessionId, activity }`, the activity as POST /activities
     * answers it. A failure rejects with a LaunchActivityError naming the
     * request that failed; an answer of another shape fails its own stage.
     * @param {{ id: number }} design
     * @param {string} description
     * @param {{ aiServices?: boolean, timeMode?: string }} [options]
     * @returns {Promise<{ sessionId: number, activity: object }>}
     */
    async launch(design, description, { aiServices, timeMode } = {}) {
      let sessionId;
      try {
        const body = await api.post('/sessions', {
          ...launchSessionFields(design),
          description,
          additionalConfig: {}
        });
        if (body?.status !== 'ok' || !Number.isSafeInteger(body.id) || body.id <= 0) {
          throw invalidAnswer('/sessions');
        }
        sessionId = body.id;
      } catch (error) {
        throw new LaunchActivityError(LAUNCH_STAGES.SESSION, error);
      }

      try {
        const body = await api.post('/activities', activityLaunchBody(sessionId, design?.id, { aiServices, timeMode }));
        if (body?.status !== 'ok' || !isPlainObject(body.activity)) {
          throw invalidAnswer('/activities');
        }
        return { sessionId, activity: body.activity };
      } catch (error) {
        throw new LaunchActivityError(LAUNCH_STAGES.ACTIVITY, error, { sessionId });
      }
    },

    /**
     * Archives (`archived` true) or restores (false) the activity of session
     * `sessionId` (#1048). Resolves `{ id, archived }`, the flag the server
     * stored. The server refuses to archive an activity that is not finished
     * with 409 ACTIVITY_NOT_FINISHED; restoring is always allowed.
     * @returns {Promise<{ id: number, archived: boolean }>}
     */
    async archive(sessionId, archived) {
      const path = `/activities/${positiveId(sessionId, 'session')}/archive`;
      const body = await api.patch(path, { archived: archived === true });
      const result = okResult(body, path, (value) => isPlainObject(value) && typeof value.archived === 'boolean');
      return { id: Number(result.id), archived: result.archived };
    },

    /**
     * The item types the activity has a responses report for (#1375), such
     * as `semantic-differential`, in the order they first appear, without
     * repetitions. Only the activity's teacher reads them; another answers
     * 404. The downloads themselves are server URLs the page opens
     * (model/activityReports.js).
     * @returns {Promise<string[]>}
     */
    async reports(sessionId) {
      const path = reportsUrl(positiveId(sessionId, 'session'));
      const body = await api.get(path);
      if (!isPlainObject(body) || !Array.isArray(body.itemTypes)) {
        throw invalidAnswer(path);
      }
      return reportItemTypes(body);
    }
  };
}

/** The pages' activities API, over teacherApi. */
export const activitiesApi = createActivitiesApi(teacherApi);
