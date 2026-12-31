// The activities on the teacher's home (#1578, epic #1503): "Actividades en
// curso" and "Terminadas recientemente", from the Activities page's tables
// (activityTables.js), by homeActivitySections.js, and the links from the
// home to the Activities page, as targets of activityLinks.js.
import { ACTIVITY_TAB_FINISHED } from './activitiesTable.js';
import { ACTIVITIES_FILTER_NOT_STARTED } from './activitiesFilters.js';
import { activitiesPageTarget } from './activityLinks.js';

export {
  HOME_FINISHED_ROWS,
  HOME_ONGOING_ROWS,
  countedKey,
  homeActivitySections
} from './homeActivitySections.js';

/**
 * The home's links to the Activities page: "En curso", its "Sin iniciar"
 * filter, and "Terminadas".
 */
export function homeActivityTargets() {
  return {
    ongoing: activitiesPageTarget({}),
    notStarted: activitiesPageTarget({ status: ACTIVITIES_FILTER_NOT_STARTED }),
    finished: activitiesPageTarget({ tab: ACTIVITY_TAB_FINISHED })
  };
}
