// The API modules the case library calls (#1604, epic #1504): the cases
// (cases/api/casesApi.js) and, for the rows' language names, GET /languages
// (designs/api/designsApi.js). The page takes them as a `services` prop, so
// tests pass modules built on a fake API client.
import { designsApi } from '../../designs/api/designsApi.js';
import { casesApi } from '../api/casesApi.js';

export const CASES_LIBRARY_SERVICES = Object.freeze({
  casesApi,
  designsApi
});
