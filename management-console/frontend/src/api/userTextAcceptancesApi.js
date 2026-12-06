import { parseJson } from './usersApi.js';

// The legal texts an account accepted (epic #1245, #1250):
// { locale, acceptances }, each acceptance `{ documentKey, locale,
// accepted, effective, status }` (see the backend's
// services/text-acceptance.service.js).
export async function fetchUserTextAcceptances(userId) {
  const response = await fetch(`/mng/api/users/${userId}/text-acceptances`, {
    method: 'GET',
    credentials: 'include',
    headers: {
      Accept: 'application/json'
    }
  });

  return parseJson(response);
}
