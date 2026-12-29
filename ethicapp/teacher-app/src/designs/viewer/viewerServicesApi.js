// The AI services reads of the design viewer's phases (#1554, epic #1505),
// in the shape the dashboard's phase services reader takes
// (src/dashboard/rail/phaseServices.js describePhaseServices): the listing
// and the instance configurations of src/designs/api/externalServicesApi.js,
// each read once per language and page, so a design of many phases asks
// once, as the AngularJS catalog service's cache did. A failed read is not
// kept: the next phase asks again.
import { externalServicesApi as defaultExternalServicesApi } from '../api/externalServicesApi.js';

function remembered(cache, key, read) {
  if (!cache.has(key)) {
    const request = read();
    cache.set(key, request);
    request.catch(() => cache.delete(key));
  }
  return cache.get(key);
}

/**
 * @param {{ catalog: Function, instanceConfiguration: Function }} [api] -
 *     The external services API (src/designs/api/externalServicesApi.js).
 * @returns {{ externalServices: (locale: string) => Promise<object[]>,
 *     instanceConfiguration: (serviceId: string, locale: string) => Promise<object> }}
 */
export function createViewerServicesApi(api = defaultExternalServicesApi) {
  const listings = new Map();
  const configurations = new Map();

  return {
    externalServices(locale) {
      return remembered(listings, locale, () => api.catalog({ locale }));
    },
    instanceConfiguration(serviceId, locale) {
      return remembered(configurations, `${locale}|${serviceId}`,
        () => api.instanceConfiguration(serviceId, { locale }));
    }
  };
}
