import { NOTICE_TIMEOUT_MS } from '@ethicapp/teacher-helpers/design-action-feedback.js';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * One notice at a time (#1553, epic #1505), as the AngularJS designs page
 * shows them: a new one replaces the last, and each goes away after
 * NOTICE_TIMEOUT_MS or when dismissed.
 * @returns {{ notice: object|null, showNotice: (notice: object) => void, dismissNotice: () => void }}
 */
export function useTimedNotice(timeoutMs = NOTICE_TIMEOUT_MS) {
  const [notice, setNotice] = useState(null);
  const timer = useRef(null);

  const cancelTimer = () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  useEffect(() => cancelTimer, []);

  const showNotice = useCallback((next) => {
    cancelTimer();
    setNotice(next);
    timer.current = setTimeout(() => {
      timer.current = null;
      setNotice((current) => (current === next ? null : current));
    }, timeoutMs);
  }, [timeoutMs]);

  const dismissNotice = useCallback(() => {
    cancelTimer();
    setNotice(null);
  }, []);

  return { notice, showNotice, dismissNotice };
}
