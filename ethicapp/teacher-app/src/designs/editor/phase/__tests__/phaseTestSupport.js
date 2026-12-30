// Fakes of what the phase's settings read (#1557): the AI services catalog
// and the case inputs check (phaseServices.js), for PhaseServicesContext.
import { vi } from 'vitest';
import { ApiError, API_ERROR_KINDS } from '../../../../api/apiError.js';

/** A service of GET /external-services, with labels in both languages. */
export function catalogService(id, { label = id, labelEs = label, description = '', usesLlm = false, descriptor = true } = {}) {
  return {
    id,
    scopes: ['chat'],
    ui: {
      translations: {
        en_US: { label, description },
        es_CL: { label: labelEs, description }
      }
    },
    descriptor: descriptor ? { name: id, usesLlm } : null,
    usable: true
  };
}

/** The answer of GET /external-services/:id/instance-configuration. */
export function instanceConfiguration(fields, extra = {}) {
  return { serviceId: 'svc', available: true, stale: false, fields, ...extra };
}

export function notFoundError() {
  return new ApiError({ kind: API_ERROR_KINDS.APPLICATION, status: 404 });
}

/**
 * A fake external services API: `services` (phase scopes), `caseServices`,
 * `registeredIds` (default: the services' ids), `configurations` by service
 * id (an answer, or an Error to reject with).
 */
export function fakeExternalServicesApi({
  services = [],
  caseServices = [],
  registeredIds,
  configurations = {},
  catalogError = null
} = {}) {
  return {
    catalog: vi.fn(async ({ scopes = [] } = {}) => {
      if (scopes.includes('case')) {
        return caseServices;
      }
      if (catalogError) {
        throw catalogError;
      }
      return services;
    }),
    registeredIds: vi.fn(async () => registeredIds ?? services.map((service) => service.id)),
    instanceConfiguration: vi.fn(async (serviceId) => {
      const answer = configurations[serviceId];
      if (answer instanceof Error) {
        throw answer;
      }
      if (!answer) {
        throw notFoundError();
      }
      return answer;
    })
  };
}

/** A fake designs API for the case inputs check: `inputs` it answers. */
export function fakeCaseInputsApi({ inputs = [] } = {}) {
  return {
    checkCaseInputs: vi.fn(async () => ({ inputs, missing: [], unchecked: [] }))
  };
}

/** The value of PhaseServicesContext: no AI service, no case input. */
export function quietPhaseServices({ externalServices, designs } = {}) {
  return {
    externalServices: externalServices ?? fakeExternalServicesApi(),
    designs: designs ?? fakeCaseInputsApi()
  };
}
