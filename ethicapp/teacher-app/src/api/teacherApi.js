// The page's API client: an expired session starts the page's expiry flow
// (sessionExpiry.js). Components import `teacherApi`; tests build their own
// client with createApiClient and a fake fetch.
import { createApiClient } from './apiClient.js';
import { sessionExpiry } from './sessionExpiry.js';

export const teacherApi = createApiClient({
  onExpired: ({ requestId }) => sessionExpiry.start({ requestId })
});

/**
 * A light call that succeeds while the teacher's session is valid, for the
 * realtime connection monitor's check after a refused handshake.
 */
export function checkTeacherSession() {
  return teacherApi.get('/users/profile');
}
