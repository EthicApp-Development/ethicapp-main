// A phase's AI services as the "AI services" card lists them (#1528, epic
// #1502): one entry per enabled service, with its name in the UI language,
// a one-line digest of its settings and what its details show. The same
// reading as the AngularJS phase-external-services-summary component, over
// the helpers of service-configuration-summary.js.
import {
  compactSettingsLine,
  phaseEnabledServiceIds,
  phaseServiceConfiguration,
  serviceDisplayName,
  storedSettingRows,
  summarizeServiceSettings
} from '@ethicapp/teacher-helpers/service-configuration-summary.js';

/**
 * The statuses of a service entry:
 * - `ready`: its settings are described (`rows`, `summaryLine`);
 * - `unavailable`: the listing or the service did not answer;
 * - `not_available`: this installation does not offer it now;
 * - `no_settings`: it has no instance configuration.
 */
export const SERVICE_STATUS = Object.freeze({
  READY: 'ready',
  UNAVAILABLE: 'unavailable',
  NOT_AVAILABLE: 'not_available',
  NO_SETTINGS: 'no_settings'
});

async function describeService({ api, designPhase, serviceId, listing, locale }) {
  const configuration = phaseServiceConfiguration(designPhase, serviceId);
  const listed = listing?.find((service) => service.id === serviceId) ?? null;
  const storedRows = storedSettingRows(configuration);
  const name = serviceDisplayName(listed, locale);
  const base = {
    id: serviceId,
    name,
    usesLlm: listed?.descriptor?.usesLlm === true,
    storedRows,
    // Without a friendly name, the technical id is a detail too.
    hasDetails: !name || storedRows.length > 0
  };

  if (!listing) {
    return { ...base, status: SERVICE_STATUS.UNAVAILABLE };
  }
  if (!listed) {
    return { ...base, status: SERVICE_STATUS.NOT_AVAILABLE };
  }
  if (!listed.descriptor) {
    return { ...base, status: SERVICE_STATUS.NO_SETTINGS };
  }

  try {
    const result = await api.instanceConfiguration(serviceId, locale);
    if (!result?.available) {
      return { ...base, status: SERVICE_STATUS.UNAVAILABLE };
    }
    const summary = summarizeServiceSettings(result.fields || [], configuration);
    return {
      ...base,
      name: base.name || result.name || null,
      usesLlm: result.usesLlm === true,
      status: SERVICE_STATUS.READY,
      stale: result.stale === true,
      rows: summary.rows,
      summaryLine: compactSettingsLine(summary.rows),
      retiredFields: storedSettingRows(Object.fromEntries(summary.retiredFields.map(({ key, value }) => [key, value])))
    };
  } catch (error) {
    return { ...base, status: error?.status === 404 ? SERVICE_STATUS.NO_SETTINGS : SERVICE_STATUS.UNAVAILABLE };
  }
}

/**
 * Every enabled service of the design phase, described in `locale`. A
 * listing that cannot be read leaves each service `unavailable`.
 * @param {{ api: ReturnType<import('./railApi.js').createRailApi>, designPhase: object|null,
 *     locale: string, logger?: { warn: Function } }} options
 */
export async function describePhaseServices({ api, designPhase, locale, logger = console }) {
  const serviceIds = phaseEnabledServiceIds(designPhase);
  if (serviceIds.length === 0) {
    return [];
  }

  let listing = null;
  try {
    listing = await api.externalServices(locale);
  } catch (error) {
    logger.warn('[DashboardRail] The AI services listing is unavailable.', error);
  }

  return Promise.all(serviceIds.map((serviceId) => describeService({ api, designPhase, serviceId, listing, locale })));
}

/** A not-running service's name in `locale`, or its id without one. */
export function notRunningServiceName(service, locale) {
  return serviceDisplayName(service, locale) || service?.id || '';
}
