// The AI services catalog the design editor and viewer read (#1552, epic
// #1505): the teacher routes of ethicapp/backend/controllers/
// external-services.js. A port of the AngularJS
// ExternalServicesCatalogService (services/external-services-catalog.service.js)
// without its caches. Every read sends the language the page shows
// (`locale`, #745), so service names and field labels match the screen.
import { teacherApi } from '../../api/teacherApi.js';
import { isPlainObject, okResult, pathSegment } from '../../api/apiAnswers.js';

/** The scopes GET /external-services accepts. */
export const SERVICE_SCOPES = Object.freeze(['case', 'design', 'response', 'chat']);

// The server reads repeated `scope` parameters as a list, as $http sends an
// array; the API client's `query` would join them with commas.
function catalogPath(scopes, locale) {
  const params = new URLSearchParams();
  for (const scope of scopes) {
    if (!SERVICE_SCOPES.includes(scope)) {
      throw new TypeError(`Not a service scope: ${String(scope)}`);
    }
    params.append('scope', scope);
  }
  if (locale) {
    params.append('locale', locale);
  }
  const search = params.toString();
  return search ? `/external-services?${search}` : '/external-services';
}

/**
 * @param {{ get: Function }} api - An API client (createApiClient), such as
 *     the page's `teacherApi`.
 */
export function createExternalServicesApi(api) {
  return {
    /**
     * The services usable now under the installation's AI service policy
     * (GET /external-services), those that declare one of `scopes` when
     * given: `{ id, scopes, ui: { ..., translations }, descriptor, usable,
     * ... }`.
     * @param {{ scopes?: string[], locale?: string }} [options]
     */
    async catalog({ scopes = [], locale } = {}) {
      const path = catalogPath([scopes].flat(), locale);
      return okResult(await api.get(path), path, Array.isArray);
    },

    /**
     * The ids of every service the installation registers, usable now or
     * not (GET /external-services/registered-ids, #1458). A service a design
     * enables that is not among them is "unlisted".
     * @returns {Promise<string[]>}
     */
    async registeredIds() {
      const path = '/external-services/registered-ids';
      return okResult(await api.get(path), path, Array.isArray);
    },

    /**
     * The settings a service's capability descriptor advertises (GET
     * /external-services/:id/instance-configuration, #728): `{ serviceId,
     * available: true, stale, name, usesLlm, locale, fields }`, or
     * `{ serviceId, available: false, reason }` when the descriptor cannot
     * be read. Rejects with 404 for a service that is unknown, not usable or
     * without a descriptor.
     * @param {string} serviceId
     * @param {{ locale?: string }} [options]
     */
    async instanceConfiguration(serviceId, { locale } = {}) {
      const path = `/external-services/${pathSegment(serviceId, 'service id')}/instance-configuration`;
      const body = await api.get(path, locale ? { query: { locale } } : undefined);
      return okResult(body, path, isPlainObject);
    }
  };
}

/** The page's external services API, over teacherApi. */
export const externalServicesApi = createExternalServicesApi(teacherApi);
