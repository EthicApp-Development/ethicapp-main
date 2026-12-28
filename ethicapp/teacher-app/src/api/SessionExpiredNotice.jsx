import { useSyncExternalStore } from 'react';
import { useI18n } from '@ethicapp/shared/i18n/i18nContext.js';
import { sessionExpiry } from './sessionExpiry.js';

/**
 * `{ requestId }` once the session expired, null before; re-renders when the
 * flow starts.
 * @param {ReturnType<import('./sessionExpiry.js').createSessionExpiryFlow>} [flow]
 */
export function useSessionExpiry(flow = sessionExpiry) {
  return useSyncExternalStore(flow.subscribe, flow.getSnapshot, flow.getSnapshot);
}

/**
 * The notice shown while the redirect to sign-in is pending, with the
 * AngularJS app's keys (`session_expired_notice`,
 * `session_expired_sign_in_now`) and its link to sign in at once. The shell
 * (#1511) renders it once for the page.
 * @param {{ flow?: ReturnType<import('./sessionExpiry.js').createSessionExpiryFlow> }} props
 */
export default function SessionExpiredNotice({ flow = sessionExpiry }) {
  const expiry = useSessionExpiry(flow);
  const { t } = useI18n();

  if (!expiry) {
    return null;
  }

  return (
    <div className="alert alert-warning d-flex align-items-center gap-2 m-3" role="alert">
      <span className="spinner-border spinner-border-sm" aria-hidden="true" />
      <span>{t('session_expired_notice')}</span>
      <a className="btn btn-outline-secondary btn-sm ms-auto" href={flow.signInPath}>
        {t('session_expired_sign_in_now')}
      </a>
    </div>
  );
}
