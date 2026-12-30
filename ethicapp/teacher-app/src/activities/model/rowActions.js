// What each row action of the Activities page and the home does (#1578,
// epic #1503), as the AngularJS ActivityRowActionsService does it
// (services/activity-row-actions.service.js), without the doing: a plain
// plan the page carries out.
//
// - `navigate`: open a page, `target` from activityLinks.js. "Abrir
//   dashboard", "Ver diseño", "Ver caso", "Reportes" and "Lanzar de nuevo".
// - `copy-code`: copy `code` to the clipboard, then show codeCopiedNotice or
//   copyFailureNotice (activityNotices.js).
// - `set-archived`: archive (`archived` true) or restore the activity with
//   activitiesApi.archive(sessionId, archived), then show
//   archiveChangeNotice or, on failure, archiveChangeFailure. `title` is the
//   row's, for the notice.
//
// A missing, disabled or unknown entry has no plan (null), as the AngularJS
// service ignores it. While an action on a row is pending the page keeps a
// second one from running, as the service's `busy` rows do.
import {
  ROW_ACTION_ARCHIVE,
  ROW_ACTION_COPY_CODE,
  ROW_ACTION_LAUNCH_AGAIN,
  ROW_ACTION_OPEN_DASHBOARD,
  ROW_ACTION_REPORTS,
  ROW_ACTION_RESTORE,
  ROW_ACTION_VIEW_CASE,
  ROW_ACTION_VIEW_DESIGN
} from '@ethicapp/teacher-helpers/activities-table.js';
import {
  ACTIVITY_LINK_PAGES,
  activityDashboardTarget,
  activityLaunchTarget,
  activityReportsTarget,
  casePageTarget,
  designViewerTarget
} from './activityLinks.js';

export const ROW_ACTION_KINDS = Object.freeze({
  NAVIGATE: 'navigate',
  COPY_CODE: 'copy-code',
  SET_ARCHIVED: 'set-archived'
});

function navigate(target) {
  return { kind: ROW_ACTION_KINDS.NAVIGATE, target };
}

function setArchived(row, archived) {
  return { kind: ROW_ACTION_KINDS.SET_ARCHIVED, sessionId: row.id, title: row.titleText ?? '', archived };
}

const PLANS = {
  [ROW_ACTION_OPEN_DASHBOARD]: (row) => navigate(activityDashboardTarget(row.id)),
  [ROW_ACTION_REPORTS]: (row, pages) => navigate(activityReportsTarget(row.id, pages)),
  [ROW_ACTION_VIEW_DESIGN]: (row) => (row.designId ? navigate(designViewerTarget(row.designId)) : null),
  [ROW_ACTION_VIEW_CASE]: (row) => (row.caseId ? navigate(casePageTarget(row.caseId)) : null),
  [ROW_ACTION_LAUNCH_AGAIN]: (row, pages) => (
    row.designId ? navigate(activityLaunchTarget(row.designId, pages)) : null
  ),
  [ROW_ACTION_COPY_CODE]: (row) => (row.code ? { kind: ROW_ACTION_KINDS.COPY_CODE, code: row.code } : null),
  [ROW_ACTION_ARCHIVE]: (row) => setArchived(row, true),
  [ROW_ACTION_RESTORE]: (row) => setArchived(row, false)
};

/**
 * The plan of a row's entry (`row.primary` or one of `row.menu`), or null.
 * @param {object} row - A row of activityTables.
 * @param {{ id: string, disabled?: boolean }} action
 * @param {object} [pages] - The React page flags (activityLinks.js).
 */
export function rowActionPlan(row, action, pages = ACTIVITY_LINK_PAGES) {
  if (!row || row.id === null || row.id === undefined || !action || action.disabled === true) {
    return null;
  }
  if (!Object.hasOwn(PLANS, action.id)) {
    return null;
  }
  return PLANS[action.id](row, pages);
}

/**
 * The target of a navigating entry, for a page that draws it as a link
 * (so it can open in a new tab), else null.
 */
export function rowActionTarget(row, action, pages = ACTIVITY_LINK_PAGES) {
  const plan = rowActionPlan(row, action, pages);
  return plan?.kind === ROW_ACTION_KINDS.NAVIGATE ? plan.target : null;
}
