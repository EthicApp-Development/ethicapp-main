// The profile page's API (#1583, epic #1503), over an API client
// (src/api/apiClient.js). It sends what the AngularJS UserProfileService
// sent, without the reCAPTCHA token the endpoints no longer ask for.
import { teacherApi } from '../api/teacherApi.js';

export const PROFILE_PATH = '/users/profile';
export const CSRF_TOKEN_PATH = '/api/auth/csrf-token';
export const PASSWORD_RESET_PATH = '/api/auth/forgot';
export const CSRF_HEADER = 'X-CSRF-Token';

// The fields POST /users/profile reads besides the picture.
const PROFILE_FIELDS = Object.freeze(['firstname', 'lastname', 'sex', 'preferred_locale']);

/**
 * @param {ReturnType<import('../api/apiClient.js').createApiClient>} api
 */
export function createProfileApi(api) {
  return {
    /**
     * The teacher's profile, GET /users/profile: `{ id, firstname, lastname,
     * name, sex, email, role, preferred_locale, profile_image_path,
     * profile_image_topbar_path }`.
     */
    async load() {
      const body = await api.get(PROFILE_PATH);
      if (!body?.data || typeof body.data !== 'object') {
        throw new Error(`GET ${PROFILE_PATH} answered without a profile`);
      }
      return body.data;
    },

    /**
     * Saves the name, gender and language, POST /users/profile, with the
     * picture in the multipart field `avatar` when one is given. An empty
     * `preferred_locale` is not sent, so the server keeps the saved one. Resolves
     * with what the server changed besides those fields: the picture's paths
     * and the normalized `preferred_locale`.
     * @param {{ firstname: string, lastname: string, sex: string,
     *   preferred_locale: string, avatar?: File | null }} profile
     */
    async save({ avatar = null, ...fields }) {
      // An empty language is left out: the server would save its default.
      const entries = PROFILE_FIELDS
        .map((name) => [name, fields[name] ?? ''])
        .filter(([name, value]) => name !== 'preferred_locale' || value);
      let body;
      if (avatar) {
        body = new FormData();
        entries.forEach(([name, value]) => body.append(name, value));
        body.append('avatar', avatar);
      } else {
        body = Object.fromEntries(entries);
      }
      const answer = await api.post(PROFILE_PATH, body);
      return answer?.data ?? {};
    },

    /**
     * Asks auth-backend to email a password reset link to `email`, POST
     * /api/auth/forgot, with the CSRF token auth-backend requires of every
     * POST (GET /api/auth/csrf-token).
     */
    async requestPasswordReset(email) {
      const { csrfToken } = (await api.get(CSRF_TOKEN_PATH)) ?? {};
      return api.post(PASSWORD_RESET_PATH, { email }, {
        headers: csrfToken ? { [CSRF_HEADER]: csrfToken } : {}
      });
    }
  };
}

/** The page's profile API, over teacherApi. */
export const profileApi = createProfileApi(teacherApi);
