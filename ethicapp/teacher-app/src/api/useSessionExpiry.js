import { useSyncExternalStore } from 'react';
import { sessionExpiry } from './sessionExpiry.js';

/**
 * `{ requestId }` once the session expired, null before; re-renders when the
 * flow starts.
 * @param {ReturnType<import('./sessionExpiry.js').createSessionExpiryFlow>} [flow]
 */
export function useSessionExpiry(flow = sessionExpiry) {
  return useSyncExternalStore(flow.subscribe, flow.getSnapshot, flow.getSnapshot);
}
