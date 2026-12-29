// The account's preferred locale, read from the profile the AngularJS app
// reads (`GET /users/profile`, ethicapp/backend/controllers/users/user-profile.js).
// The i18n provider takes this loader as a prop, so the shell (#1511) can
// pass one built on the app's API client instead.

/**
 * @param {{ fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<string | null>} The profile's `preferred_locale`, or null.
 */
export async function fetchProfileLocale({ fetchImpl = globalThis.fetch } = {}) {
  const response = await fetchImpl('/users/profile', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`GET /users/profile answered ${response.status}`);
  }

  const body = await response.json();
  return body?.data?.preferred_locale ?? null;
}
