// The APIs the takeout import section calls (#1582), over the page's
// teacherApi: the takeout endpoints, and the archived cases and designs its
// summary links need. Tests pass the same modules over a fake client.
import { casesApi } from '../../designs/api/casesApi.js';
import { designsApi } from '../../designs/api/designsApi.js';
import { takeoutApi } from './takeoutApi.js';

export const takeoutSectionServices = Object.freeze({ takeoutApi, casesApi, designsApi });
