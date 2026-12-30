import { designStepNeeded } from '@ethicapp/teacher-helpers/activities-empty-page.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { activityTables, hasNoActivities } from '../model/index.js';

export const LIST_STATES = Object.freeze({
  LOADING: 'loading',
  FAILED: 'failed',
  READY: 'ready'
});

/**
 * The teacher's designs as `designStepNeeded` (helpers/activities-empty-page.js)
 * reads them, over the designs API: its `loadDesigns`, then `getDesigns`. A
 * failed request rejects, and the helper then keeps the design step.
 */
function designCatalogOver(designsApi) {
  let designs = [];
  return {
    async loadDesigns() {
      designs = await designsApi.list();
      return true;
    },
    async getDesigns() {
      return designs;
    }
  };
}

/**
 * The Activities page's list (#1579, epic #1503): the teacher's activities
 * from GET /activities, and, for a teacher with none, whether the empty page
 * shows its "Prepara un diseño" step. The AngularJS catalog answered an
 * empty list when the request failed, and the page showed the empty page;
 * here a failed load is its own state, with `retry`.
 *
 * - `state`: LIST_STATES.LOADING, FAILED or READY;
 * - `activities`, `showDesignStep`;
 * - `retry()`: loads again after a failure;
 * - `reload()`: loads the activities again in place, after the server said
 *   the list was stale (a 409 on an archive change);
 * - `setArchived(sessionId, archived)`: the archived flag the server stored.
 *
 * @param {{ activitiesApi: object, designsApi: object }} services
 */
export function useActivitiesList({ activitiesApi, designsApi }) {
  const [list, setList] = useState({ state: LIST_STATES.LOADING, activities: [], showDesignStep: true });
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    let active = true;

    (async () => {
      let activities;
      try {
        activities = await activitiesApi.list();
      } catch (error) {
        console.error('[ActivitiesPage] Could not load the activities.', error);
        if (active) {
          setList({ state: LIST_STATES.FAILED, activities: [], showDesignStep: true });
        }
        return;
      }
      // The designs are read only for the empty page, so a teacher with
      // activities makes no request for them, and before the page shows, so
      // its first step does not flicker.
      const showDesignStep = hasNoActivities(activityTables(activities))
        ? await designStepNeeded(designCatalogOver(designsApi))
        : true;
      if (active) {
        setList({ state: LIST_STATES.READY, activities, showDesignStep });
      }
    })();

    return () => {
      active = false;
      mounted.current = false;
    };
  }, [activitiesApi, designsApi, attempt]);

  const retry = useCallback(() => {
    setList((current) => ({ ...current, state: LIST_STATES.LOADING }));
    setAttempt((count) => count + 1);
  }, []);

  const reload = useCallback(async () => {
    try {
      const activities = await activitiesApi.list();
      if (mounted.current) {
        setList((current) => ({ ...current, activities }));
      }
    } catch (error) {
      console.warn('[ActivitiesPage] Could not reload the activities.', error);
    }
  }, [activitiesApi]);

  const setArchived = useCallback((sessionId, archived) => {
    setList((current) => ({
      ...current,
      activities: current.activities.map((activity) => (
        Number(activity?.sessionId) === Number(sessionId) ? { ...activity, archived: archived === true } : activity
      ))
    }));
  }, []);

  return { ...list, retry, reload, setArchived };
}
