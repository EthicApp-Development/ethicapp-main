import { useCallback, useState } from 'react';
import { withActivityNotices, withoutActivityNotice } from '../activityChanges.js';

/**
 * The notices of corrections and restarts of the activity (epic #1414,
 * #1422), page state only: activityChanges.js decides which notices an
 * event shows, and the participant dismisses each one.
 *
 * @param {number} sessionId - Another activity starts with no notices.
 * @returns {{ notices: Array<object>, showNotices: Function, clearNotices: Function, dismissNotice: Function }}
 */
export function useActivityChangeNotices(sessionId) {
  const [notices, setNotices] = useState([]);

  // Dropped while rendering, so the last activity's notices never show in the
  // new one. Object.is: a route whose id is not a number gives NaN each time.
  const [noticesSessionId, setNoticesSessionId] = useState(sessionId);
  if (!Object.is(noticesSessionId, sessionId)) {
    setNoticesSessionId(sessionId);
    setNotices([]);
  }

  const showNotices = useCallback((incoming) => {
    setNotices((previous) => withActivityNotices(previous, incoming));
  }, []);

  const clearNotices = useCallback(() => {
    setNotices((previous) => (previous.length === 0 ? previous : []));
  }, []);

  const dismissNotice = useCallback((id) => {
    setNotices((previous) => withoutActivityNotice(previous, id));
  }, []);

  return { notices, showNotices, clearNotices, dismissNotice };
}
