// What the launch wizard reads when it opens, and its choice (#1581, epic
// #1503): the designs (GET /designs) and the teacher's activities (GET
// /activities), as the AngularJS wizard reads them
// (DesignCatalogService.getDesigns(true), ActivityCatalogService
// .loadActivities()), then the design the route names, preselected when it
// can be launched, with enough rows shown for its row to be visible.
//
// The activities only order the list, date its rows and offer earlier
// descriptions, so a failed read of them leaves those out, as the AngularJS
// catalog's empty list did. A failed read of the designs fails the page, with
// a retry, where the AngularJS wizard showed the "no designs" message.
import { useCallback, useEffect, useReducer } from 'react';
import { LAUNCH_LIST_PAGE_SIZE, launchList, routePreselection } from './launchDesigns.js';

export const LAUNCH_DATA_STATUS = Object.freeze({
  LOADING: 'loading',
  READY: 'ready',
  FAILED: 'failed'
});

const INITIAL_STATE = Object.freeze({
  status: LAUNCH_DATA_STATUS.LOADING,
  attempt: 0,
  designs: [],
  activities: [],
  selectedId: null,
  visibleCount: LAUNCH_LIST_PAGE_SIZE,
  routeDesignUnavailable: false
});

function reducer(state, action) {
  switch (action.type) {
    case 'loaded': {
      const { designs, activities, routeDesignId, hasRouteDesign } = action;
      const { rows } = launchList(designs, activities, { query: '' });
      const preselection = routePreselection(designs, rows, routeDesignId);
      return {
        ...state,
        status: LAUNCH_DATA_STATUS.READY,
        designs,
        activities,
        selectedId: preselection.designId,
        visibleCount: preselection.visibleCount,
        routeDesignUnavailable: hasRouteDesign && preselection.designId === null
      };
    }
    case 'failed':
      return { ...state, status: LAUNCH_DATA_STATUS.FAILED, designs: [], activities: [] };
    case 'reload':
      return { ...state, status: LAUNCH_DATA_STATUS.LOADING, attempt: state.attempt + 1 };
    case 'select':
      return { ...state, selectedId: action.designId };
    case 'resetVisible':
      return { ...state, visibleCount: LAUNCH_LIST_PAGE_SIZE };
    case 'showMore':
      return { ...state, visibleCount: state.visibleCount + LAUNCH_LIST_PAGE_SIZE };
    default:
      return state;
  }
}

/**
 * @param {{ designsApi: { list: Function }, activitiesApi: { list: Function } }} apis
 * @param {{ routeDesignId: number|null, hasRouteDesign: boolean }} route -
 *     The design the route names, null when the route names none or one
 *     that is not an id; `hasRouteDesign` says the route names one.
 * @returns {{ status: string, designs: object[], activities: object[],
 *     selectedId: number|null, visibleCount: number,
 *     routeDesignUnavailable: boolean, select: Function, resetVisible: Function,
 *     showMore: Function, reload: Function }}
 */
export function useLaunchData({ designsApi, activitiesApi }, { routeDesignId, hasRouteDesign }) {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const { attempt } = state;

  useEffect(() => {
    let current = true;
    Promise.all([
      designsApi.list(),
      activitiesApi.list().catch((error) => {
        console.warn('[LaunchWizard] Could not read the activities.', error);
        return [];
      })
    ]).then(([designs, activities]) => {
      if (current) {
        dispatch({ type: 'loaded', designs, activities, routeDesignId, hasRouteDesign });
      }
    }, (error) => {
      console.error('[LaunchWizard] Could not read the designs.', error);
      if (current) {
        dispatch({ type: 'failed' });
      }
    });
    return () => {
      current = false;
    };
  }, [designsApi, activitiesApi, routeDesignId, hasRouteDesign, attempt]);

  const select = useCallback((designId) => dispatch({ type: 'select', designId }), []);
  const resetVisible = useCallback(() => dispatch({ type: 'resetVisible' }), []);
  const showMore = useCallback(() => dispatch({ type: 'showMore' }), []);
  const reload = useCallback(() => dispatch({ type: 'reload' }), []);

  return { ...state, select, resetVisible, showMore, reload };
}
