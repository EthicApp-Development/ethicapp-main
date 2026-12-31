// The API modules the library and the create page call (#1553, epic #1505).
// Pages take them as a `services` prop, so tests pass modules built on a
// fake API client.
import { activitiesApi } from '../api/activitiesApi.js';
import { casesApi } from '../../cases/api/casesApi.js';
import { designsApi } from '../api/designsApi.js';
import { tagsApi } from '../api/tagsApi.js';

export const DESIGNS_AREA_SERVICES = Object.freeze({
  designsApi,
  activitiesApi,
  casesApi,
  tagsApi
});

/**
 * An ApiError as the AngularJS helpers read a failure, `{ status, data:
 * { code } }`: design-action-feedback.js picks its notice by
 * `error.data.code`.
 */
export function legacyErrorShape(error) {
  return { status: error?.status ?? null, data: { code: error?.code ?? null } };
}
