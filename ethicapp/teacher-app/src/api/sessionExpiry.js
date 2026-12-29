// What the teacher app does when an API call finds the session expired
// (#1510, epic #1501), as the AngularJS app's SessionExpiryService does
// (ethicapp/frontend/assets/js/services/session-expiry.service.js, #625): one
// notice, then, 2.5 s later, a redirect to a plain /auth/login, however many
// calls fail. Sign-in sends the teacher where the role decides; nothing from
// the interrupted page is restored and no return URL is passed (#666, #678).

export const SIGN_IN_PATH = '/auth/login';
export const SESSION_EXPIRY_REDIRECT_DELAY_MS = 2500;

/**
 * The expiry state, observable from React through useSyncExternalStore.
 * @param {object} options
 * @param {(signInPath: string) => void} options.redirect
 * @param {(callback: () => void, delayMs: number) => unknown} [options.schedule]
 * @param {number} [options.delayMs]
 */
export function createSessionExpiryFlow({
  redirect,
  schedule = (callback, delayMs) => setTimeout(callback, delayMs),
  delayMs = SESSION_EXPIRY_REDIRECT_DELAY_MS
}) {
  let expiry = null;
  const listeners = new Set();

  return {
    signInPath: SIGN_IN_PATH,
    /**
     * Starts the notice and the redirect once; returns whether this call
     * started them.
     * @param {{ requestId?: string|null }} [details]
     */
    start(details = {}) {
      if (expiry) {
        return false;
      }

      expiry = Object.freeze({ requestId: details.requestId ?? null });
      listeners.forEach((listener) => listener());
      schedule(() => redirect(SIGN_IN_PATH), delayMs);
      return true;
    },
    isStarted() {
      return expiry !== null;
    },
    /** `{ requestId }` once the session expired, null before. */
    getSnapshot() {
      return expiry;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
}

/** The page's flow: the teacher API client starts it. */
export const sessionExpiry = createSessionExpiryFlow({
  redirect: (signInPath) => window.location.assign(signInPath)
});
