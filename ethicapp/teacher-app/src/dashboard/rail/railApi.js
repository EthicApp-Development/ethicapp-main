// The endpoints the dashboard's rail reads (#1528, epic #1502), over the
// teacher app's API client (src/api/apiClient.js). They are what the
// AngularJS rail reads through ActivityCatalogService.getLaunchNotice,
// TutorModesService, ExternalServicesCatalogService and
// CasesCatalogService.getCaseByDesignId, with the same answers.
import { teacherApi } from '../../api/teacherApi.js';

// How long the rail reuses a service's instance configuration, as the
// AngularJS read-only views do (#757).
export const INSTANCE_CONFIGURATION_TTL_MS = 60 * 1000;

function invalidAnswer(path) {
  return new Error(`Unexpected answer from ${path}.`);
}

function okResult(body, path) {
  if (body?.status === 'ok' && body.result !== undefined && body.result !== null) {
    return body.result;
  }
  throw invalidAnswer(path);
}

/**
 * @param {{ get: Function }} api - An API client (createApiClient), such as
 *     the page's `teacherApi`.
 * @param {{ now?: () => number }} [options]
 */
export function createRailApi(api, { now = () => Date.now() } = {}) {
  // One listing per UI language, and its request while it loads.
  const listings = new Map();
  // Instance configurations by language and service: { promise, expiresAt }.
  const configurations = new Map();

  return {
    /**
     * The AI services the activity's design enables that will not run in it
     * (GET /activities/:id/launch-notice, #1524): `[{ id, ui: {
     * translations } }]`, in design order.
     */
    async launchNotice(sessionId) {
      const body = await api.get(`/activities/${Number(sessionId)}/launch-notice`);
      return Array.isArray(body?.servicesNotRunning) ? body.servicesNotRunning : [];
    },

    /**
     * The activity's tutor sessions (GET /activities/:id/tutor-modes, #865),
     * one per phase and question; [] when the teacher cannot read them.
     */
    async tutorModes(sessionId) {
      const path = `/activities/${encodeURIComponent(sessionId)}/tutor-modes`;
      try {
        const questions = okResult(await api.get(path), path)?.questions;
        if (!Array.isArray(questions)) {
          throw invalidAnswer(path);
        }
        return questions;
      } catch (error) {
        if (error?.status === 403 || error?.status === 404) {
          return [];
        }
        throw error;
      }
    },

    /**
     * The services this installation offers now (GET /external-services), in
     * `locale`, read once per language.
     */
    externalServices(locale) {
      if (!listings.has(locale)) {
        const path = '/external-services';
        const request = api.get(path, { query: { locale } })
          .then((body) => {
            const result = okResult(body, path);
            if (!Array.isArray(result)) {
              throw invalidAnswer(path);
            }
            return result;
          });
        listings.set(locale, request);
        // A failed read is not kept: the next one asks again.
        request.catch(() => listings.delete(locale));
      }
      return listings.get(locale);
    },

    /**
     * The instance configuration a service's descriptor advertises (#728), in
     * `locale`: `{ available, name, usesLlm, stale, fields }`. Rejects with
     * the 404 of a service without one. Shared for a minute.
     */
    instanceConfiguration(serviceId, locale) {
      const key = `${locale}|${serviceId}`;
      const shared = configurations.get(key);
      if (shared && shared.expiresAt > now()) {
        return shared.promise;
      }

      const path = `/external-services/${encodeURIComponent(serviceId)}/instance-configuration`;
      const promise = api.get(path, { query: { locale } }).then((body) => okResult(body, path));
      configurations.set(key, { promise, expiresAt: now() + INSTANCE_CONFIGURATION_TTL_MS });
      promise.catch(() => configurations.delete(key));
      return promise;
    },

    /**
     * The case of a design (GET /designs/:id/case): `{ id, title,
     * authorFirstname, authorLastname, videos, ... }`, or null for a design
     * without a case.
     */
    async designCase(designId) {
      const path = `/designs/${Number(designId)}/case`;
      const body = await api.get(path);
      const found = body?.result;
      return found && Number(found.id) > 0 ? found : null;
    }
  };
}

/** The page's rail API, over teacherApi. */
export const railApi = createRailApi(teacherApi);
