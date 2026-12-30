// The API modules the Activities page calls (#1579, epic #1503): the
// activities (activities/api/activitiesApi.js) and, for the empty page, the
// teacher's designs (designs/api/designsApi.js). The page takes them as a
// `services` prop, so tests pass modules built on a fake API client.
import { designsApi } from '../../designs/api/designsApi.js';
import { activitiesApi } from '../api/activitiesApi.js';

export const ACTIVITIES_PAGE_SERVICES = Object.freeze({
  activitiesApi,
  designsApi
});
