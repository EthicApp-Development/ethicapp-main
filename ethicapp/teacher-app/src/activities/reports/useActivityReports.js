// What the reports page (#1580, epic #1503) reads: the item types the
// activity has a responses report for, from activitiesApi.reports, and the
// activity as GET /activities lists it, for its title.
import { useEffect, useState } from 'react';

/** The states of the item types' read. */
export const REPORTS_STATUS = Object.freeze({
  // The route's id is not a positive integer: nothing is read.
  INVALID: 'invalid',
  LOADING: 'loading',
  READY: 'ready',
  // The request failed, or the answer had no `itemTypes`.
  FAILED: 'failed'
});

/**
 * The activity id of the route's `:id`, or null when it is not a positive
 * integer, as the AngularJS page checked it.
 * @param {string | undefined} param
 * @returns {number | null}
 */
export function reportsSessionId(param) {
  const text = String(param ?? '');
  const id = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * Reads the item types of activity `sessionId` (null for an invalid id) and,
 * apart, the activity itself. The title is optional: a failed list, or an
 * activity it does not hold, leaves `activity` null and changes nothing else.
 * @param {number | null} sessionId
 * @param {{ reports: Function, list: Function }} api - activitiesApi.
 * @returns {{ status: string, itemTypes: string[], activity: object | null }}
 */
export function useActivityReports(sessionId, api) {
  const [reports, setReports] = useState(() => ({
    status: sessionId === null ? REPORTS_STATUS.INVALID : REPORTS_STATUS.LOADING,
    itemTypes: []
  }));
  const [activity, setActivity] = useState(null);

  useEffect(() => {
    if (sessionId === null) {
      return undefined;
    }
    let current = true;
    api.reports(sessionId).then(
      (itemTypes) => current && setReports({ status: REPORTS_STATUS.READY, itemTypes }),
      () => current && setReports({ status: REPORTS_STATUS.FAILED, itemTypes: [] })
    );
    return () => {
      current = false;
    };
  }, [api, sessionId]);

  useEffect(() => {
    if (sessionId === null) {
      return undefined;
    }
    let current = true;
    api.list().then(
      (activities) => current && setActivity(activities.find((item) => Number(item?.sessionId) === sessionId) ?? null),
      () => current && setActivity(null)
    );
    return () => {
      current = false;
    };
  }, [api, sessionId]);

  return { ...reports, activity };
}
