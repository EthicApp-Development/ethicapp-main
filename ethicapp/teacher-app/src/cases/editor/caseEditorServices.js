// The API modules the case form reads (#1607, epic #1504). The create and
// edit pages (#1608) and the development page take them as a `services`
// prop, so tests pass modules built on a fake API client.
import { casesApi } from '../api/casesApi.js';
import { designsApi } from '../../designs/api/designsApi.js';
import { externalServicesApi } from '../../designs/api/externalServicesApi.js';
import { tagsApi } from '../../designs/api/tagsApi.js';
import { teacherShellData } from '../../shell/ShellDataContext.js';

export const CASE_EDITOR_SERVICES = Object.freeze({
  // The case endpoints: licenses, video and document support and previews,
  // create, update and updateSharing.
  casesApi,
  // GET /languages.
  languagesApi: designsApi,
  // The case-scoped AI services offered on creation.
  externalServicesApi,
  // The tag search, with the case scope.
  tagsApi,
  // The teacher's profile, for "Yo soy el primer autor".
  loadProfile: () => teacherShellData.loadProfile()
});
