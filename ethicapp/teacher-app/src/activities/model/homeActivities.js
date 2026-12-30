// The activities on the teacher's home (#1578, epic #1503): "Actividades en
// curso" and "Terminadas recientemente", from the Activities page's tables
// (activityTables.js), by the AngularJS home's helper
// (helpers/home-activities.js, through `@ethicapp/teacher-helpers`), and the
// links from the home to the Activities page, as targets that follow the
// Activities page's flag (activityLinks.js) rather than the helper's hash
// URLs.
import { ACTIVITY_TAB_FINISHED } from '@ethicapp/teacher-helpers/activities-table.js';
import { ACTIVITIES_FILTER_NOT_STARTED } from '@ethicapp/teacher-helpers/activities-filters.js';
import { ACTIVITY_LINK_PAGES, activitiesPageTarget } from './activityLinks.js';

export {
  HOME_FINISHED_ROWS,
  HOME_ONGOING_ROWS,
  countedKey,
  homeActivitySections
} from '@ethicapp/teacher-helpers/home-activities.js';

/**
 * The home's links to the Activities page: "En curso", its "Sin iniciar"
 * filter, and "Terminadas".
 */
export function homeActivityTargets(pages = ACTIVITY_LINK_PAGES) {
  return {
    ongoing: activitiesPageTarget({}, pages),
    notStarted: activitiesPageTarget({ status: ACTIVITIES_FILTER_NOT_STARTED }, pages),
    finished: activitiesPageTarget({ tab: ACTIVITY_TAB_FINISHED }, pages)
  };
}
