// The API modules the case view calls (#1606, epic #1504): the cases
// (cases/api/casesApi.js), GET /languages for the language chip
// (designs/api/designsApi.js) and the teacher's profile, which tells whether
// the teacher is the case's author. The page takes them as a `services`
// prop, so tests pass modules built on a fake API client; `analysisApis`
// goes to the analysis tabs (null: the pages' instances).
import { designsApi } from '../../designs/api/designsApi.js';
import { teacherShellData } from '../../shell/ShellDataContext.js';
import { casesApi } from '../api/casesApi.js';

export const CASE_VIEW_SERVICES = Object.freeze({
  casesApi,
  languagesApi: designsApi,
  loadProfile: () => teacherShellData.loadProfile(),
  analysisApis: null
});
