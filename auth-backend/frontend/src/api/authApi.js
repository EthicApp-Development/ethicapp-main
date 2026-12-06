import axios from 'axios';
import { authApiBaseUrl } from '../config/env';

const authApiClient = axios.create({
  baseURL: authApiBaseUrl,
  withCredentials: true
});

let csrfTokenPromise = null;

function isMutatingMethod(method = 'get') {
  return ['post', 'put', 'patch', 'delete'].includes(method.toLowerCase());
}

async function getCsrfToken() {
  if (!csrfTokenPromise) {
    csrfTokenPromise = authApiClient
      .get('/csrf-token')
      .then((response) => response.data.csrfToken)
      .catch((error) => {
        csrfTokenPromise = null;
        throw error;
      });
  }

  return csrfTokenPromise;
}

authApiClient.interceptors.request.use(async (config) => {
  if (isMutatingMethod(config.method)) {
    config.headers = config.headers || {};
    config.headers['X-CSRF-Token'] = await getCsrfToken();
  }

  return config;
});

export async function login(credentials) {
  const response = await authApiClient.post('/login', credentials);
  return response.data;
}

export async function register(payload) {
  const response = await authApiClient.post('/register', payload);
  return response.data;
}

export async function forgotPassword(payload) {
  const response = await authApiClient.post('/forgot', payload);
  return response.data;
}

export async function resetPassword(payload) {
  const response = await authApiClient.post('/reset-password', payload);
  return response.data;
}

export async function logout() {
  const response = await authApiClient.post('/logout');
  return response.data;
}

// Whether the browser already has a session: { authenticated: false }, or
// { authenticated: true, role, redirectTo } with the role's home. The short
// timeout keeps the sign-in page from waiting long before showing the form.
export async function fetchSession() {
  const response = await authApiClient.get('/session', { timeout: 5000 });
  return response.data;
}

export async function fetchInstitution() {
  const response = await authApiClient.get('/institution');
  return response.data;
}

// The text of a legal or informational document that applies in a locale
// (epic #1245): the installation's published version, or a statement that
// the bundled text applies. The timeout bounds how long a page waits before
// showing the bundled text instead.
export async function fetchInstitutionText(documentKey, locale) {
  const response = await authApiClient.get(
    `/texts/${encodeURIComponent(documentKey)}/${encodeURIComponent(locale)}`,
    { timeout: 5000 }
  );
  return response.data;
}

// The acceptance step of a sign-in (epic #1245, #1250): the texts the
// account must accept before its session is established, with
// { documents, firstSignIn, createdByAdministrator }. Answers 401 when there
// is no step (it expired, or the sign-in never stopped at it).
export async function fetchTextAcceptance() {
  const response = await authApiClient.get('/text-acceptance', { timeout: 10000 });
  return response.data;
}

// Accepts the text the page showed ({ document_key, locale, version_id,
// source }), or, with no text, completes a step with nothing left. Resolves
// to { completed: true, redirectTo } or { completed: false, documents }.
export async function acceptText(shown = {}) {
  const response = await authApiClient.post('/text-acceptance', shown);
  return response.data;
}

// The password strength limits ({ minLength, minSymbols }) that auth-backend
// enforces, for the live checklists.
export async function fetchPasswordPolicy() {
  const response = await authApiClient.get('/password-policy');
  return response.data;
}
