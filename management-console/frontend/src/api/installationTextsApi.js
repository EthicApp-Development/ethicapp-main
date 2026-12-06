import { mutatingJsonHeaders, parseJson } from './usersApi.js';

const BASE_PATH = '/mng/api/installation-texts';
// auth-backend's public endpoint with the values the bundled texts are
// filled with (#1246). The console is served from the same origin.
const INSTITUTION_VALUES_PATH = '/api/auth/institution';

function documentPath(documentKey, locale) {
  return `${BASE_PATH}/${encodeURIComponent(documentKey)}/${encodeURIComponent(locale)}`;
}

async function getJson(path) {
  const response = await fetch(path, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' }
  });
  return parseJson(response);
}

async function postJson(path, payload) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: await mutatingJsonHeaders(),
    body: JSON.stringify(payload)
  });
  return parseJson(response);
}

export async function fetchInstallationTexts() {
  return (await getJson(BASE_PATH)).documents;
}

export function fetchInstallationText(documentKey, locale) {
  return getJson(documentPath(documentKey, locale));
}

// How many accounts accepted each version, and how many a publication asks
// to accept at their next sign-in (#1250): { askedAtSignIn, accountsAsked,
// versions: [{ versionId, version, bundled, effective, acceptedBy,
// acceptedByAccountsAsked }], bundledWithoutVersion }.
export function fetchInstallationTextAcceptances(documentKey, locale) {
  return getJson(`${documentPath(documentKey, locale)}/acceptances`);
}

// The writes need the administrator's step-up confirmation: `stepUp` is
// { passkey_assertion } or { admin_password, recaptcha_token } (see
// components/common/sensitiveActionConfirmation.js). Both resolve to
// { version, document }.
// requiresAcceptance (#1250): false marks a minor change, which asks nobody
// to accept the text again.
export function publishInstallationText(
  { documentKey, locale, content, changeReason, expectedVersion, requiresAcceptance = true },
  stepUp = {}
) {
  return postJson(`${documentPath(documentKey, locale)}/versions`, {
    content,
    changeReason: changeReason || null,
    expectedVersion,
    requiresAcceptance,
    ...stepUp
  });
}

export function resetInstallationText({ documentKey, locale, expectedVersion, requiresAcceptance = true }, stepUp = {}) {
  return postJson(`${documentPath(documentKey, locale)}/reset`, { expectedVersion, requiresAcceptance, ...stepUp });
}

// { name, privacyContact, anonymizationDates, aiServices }, as the auth
// frontend reads them.
export async function fetchInstitutionTextValues() {
  const response = await fetch(INSTITUTION_VALUES_PATH, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw Object.assign(new Error('INSTITUTION_VALUES_UNAVAILABLE'), { code: 'INSTITUTION_VALUES_UNAVAILABLE' });
  }
  return response.json();
}
