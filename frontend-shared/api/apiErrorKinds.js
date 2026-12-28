// The kinds of failed API call the React frontends tell apart (#626, epic
// #1501): an expired session, a refusal, an outage, a network failure, a
// timeout, and the application's own answer. Each app classifies its own
// errors into these kinds (the student app from Axios errors, the teacher app
// from fetch responses), and shared code such as the realtime connection
// monitor reads only the kind.

export const API_ERROR_KINDS = Object.freeze({
  EXPIRED: 'expired',
  FORBIDDEN: 'forbidden',
  UNAVAILABLE: 'unavailable',
  NETWORK: 'network',
  TIMEOUT: 'timeout',
  APPLICATION: 'application'
});
