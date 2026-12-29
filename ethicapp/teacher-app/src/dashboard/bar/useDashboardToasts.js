import { useCallback, useEffect, useRef, useState } from 'react';

// How long each toast of the AngularJS dashboard stays (dashboard.controller.js,
// phase-timer.component.js).
export const TOAST_TIMEOUTS_MS = Object.freeze({
  DEADLINE_ADVANCE: 8000,
  MISSING_CASE_INPUTS: 12000,
  PHASE_CLOCK: 8000
});

let lastToastId = 0;

/**
 * The dashboard's toasts (#1527), the AngularJS dashboard's `toast` under
 * the activity bar. `showToast({ type, messageKey, params, timeout })` adds
 * one, translated when drawn so it follows the page's language; `type` is a
 * Bootstrap alert type ("info", "warning", "danger", "success"). A toast
 * goes away after `timeout` ms, or when the teacher closes it.
 * @returns {{ toasts: Array<object>, showToast: Function, dismissToast: Function }}
 */
export function useDashboardToasts() {
  const [toasts, setToasts] = useState([]);
  const timersRef = useRef(new Map());

  const dismissToast = useCallback((id) => {
    clearTimeout(timersRef.current.get(id));
    timersRef.current.delete(id);
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback(({ type = 'info', messageKey, params = {}, timeout = 0 }) => {
    lastToastId += 1;
    const id = lastToastId;
    setToasts((previous) => [...previous, { id, type, messageKey, params }]);
    if (timeout > 0) {
      timersRef.current.set(id, setTimeout(() => dismissToast(id), timeout));
    }
    return id;
  }, [dismissToast]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  return { toasts, showToast, dismissToast };
}
