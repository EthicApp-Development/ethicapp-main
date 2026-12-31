// What each action of the case library's rows and of the case view does
// (#1602, epic #1504), as the AngularJS CasesPageController and
// CaseViewController run them, without the doing: a plain plan the page
// carries out.
//
// - `navigate`: open a page, `target` from caseLinks.js or designLinks.js.
//   "Edit" and "Replace PDF" open the editor, "View" the case's page, "New
//   design with this case" the design form with the case.
// - `duplicate`: casesApi.duplicate(caseId); with `thenEdit` ("Duplicate to
//   edit", for a case in use) the copy opens in the editor
//   (caseEditorTarget(copy.id)), else a notice names it.
// - `set-archived`: casesApi.setArchived(caseId, archived), "Archive" and
//   "Restore".
// - `delete`: ask first (the delete dialog, which can offer to archive
//   instead), then casesApi.remove(caseId).
// - `import`: casesApi.importCase(caseId), the case view's "Import".
//
// A missing, disabled or unknown action has no plan (null), as the AngularJS
// pages ignore it. "Imported · View copy" of the case view is a link: its
// action carries its `target` (caseView.js).
import {
  CASES_TAB_MINE,
  ROW_ACTION_ARCHIVE,
  ROW_ACTION_DELETE,
  ROW_ACTION_DUPLICATE,
  ROW_ACTION_DUPLICATE_TO_EDIT,
  ROW_ACTION_EDIT,
  ROW_ACTION_NEW_DESIGN,
  ROW_ACTION_REPLACE_PDF,
  ROW_ACTION_RESTORE,
  ROW_ACTION_VIEW
} from '@ethicapp/teacher-helpers/cases-table.js';
import { CASE_VIEW_ACTION_IMPORT } from '@ethicapp/teacher-helpers/case-view.js';
import {
  NOTICE_ACTION_EDIT_COPY,
  NOTICE_ACTION_SHOW_IN_MINE,
  NOTICE_ACTION_UNDO_ARCHIVE
} from '@ethicapp/teacher-helpers/case-action-feedback.js';
import { newDesignTarget } from '../../designs/designLinks.js';
import { CASE_LINK_PAGES, caseEditorTarget, casePageTarget } from '../caseLinks.js';

export const CASE_ACTION_KINDS = Object.freeze({
  NAVIGATE: 'navigate',
  DUPLICATE: 'duplicate',
  SET_ARCHIVED: 'set-archived',
  DELETE: 'delete',
  IMPORT: 'import',
  SHOW_TAB: 'show-tab'
});

function navigate(target) {
  return { kind: CASE_ACTION_KINDS.NAVIGATE, target };
}

function duplicate(subject, thenEdit) {
  return { kind: CASE_ACTION_KINDS.DUPLICATE, caseId: subject.id, thenEdit };
}

function titleOf(subject) {
  return typeof subject.title === 'string' ? subject.title : '';
}

const PLANS = {
  [ROW_ACTION_EDIT]: (subject, pages) => navigate(caseEditorTarget(subject.id, pages)),
  [ROW_ACTION_REPLACE_PDF]: (subject, pages) => navigate(caseEditorTarget(subject.id, pages)),
  [ROW_ACTION_VIEW]: (subject, pages) => navigate(casePageTarget(subject.id, pages)),
  [ROW_ACTION_NEW_DESIGN]: (subject) => navigate(newDesignTarget({ caseId: subject.id })),
  [ROW_ACTION_DUPLICATE]: (subject) => duplicate(subject, false),
  [ROW_ACTION_DUPLICATE_TO_EDIT]: (subject) => duplicate(subject, true),
  [ROW_ACTION_ARCHIVE]: (subject) => ({
    kind: CASE_ACTION_KINDS.SET_ARCHIVED, caseId: subject.id, title: titleOf(subject), archived: true
  }),
  [ROW_ACTION_RESTORE]: (subject) => ({
    kind: CASE_ACTION_KINDS.SET_ARCHIVED, caseId: subject.id, title: titleOf(subject), archived: false
  }),
  [ROW_ACTION_DELETE]: (subject) => ({ kind: CASE_ACTION_KINDS.DELETE, caseId: subject.id, title: titleOf(subject) }),
  [CASE_VIEW_ACTION_IMPORT]: (subject) => ({ kind: CASE_ACTION_KINDS.IMPORT, caseId: subject.id })
};

/**
 * The plan of an action of a library row (`row.primary` or one of
 * `row.menu`) or of the case view (`view.primary`, `view.menu`), or null.
 * @param {{ id: number, title?: string }} subject - The row, or the view.
 * @param {{ id: string, disabled?: boolean }} action
 * @param {object} [pages] - The React page flags (caseLinks.js).
 */
export function caseActionPlan(subject, action, pages = CASE_LINK_PAGES) {
  if (!subject || subject.id === null || subject.id === undefined || !action || action.disabled === true) {
    return null;
  }
  if (!Object.hasOwn(PLANS, action.id)) {
    return null;
  }
  return PLANS[action.id](subject, pages);
}

/**
 * The target of a navigating action, for a page that draws it as a link (so
 * it can open in a new tab), else null.
 */
export function caseActionTarget(subject, action, pages = CASE_LINK_PAGES) {
  const plan = caseActionPlan(subject, action, pages);
  return plan?.kind === CASE_ACTION_KINDS.NAVIGATE ? plan.target : null;
}

/**
 * What a notice's link does (caseNotices.js): "Edit copy" opens the copy in
 * the editor, "View in My cases" opens that tab, and "Undo" restores the
 * case just archived; its notice has no title, so the page names the case
 * from its lists (findCaseTitle), as the AngularJS page does. Null for an
 * unknown link.
 * @param {{ id: string, caseId?: number }} action
 * @param {object} [pages]
 */
export function caseNoticeActionPlan(action, pages = CASE_LINK_PAGES) {
  switch (action?.id) {
    case NOTICE_ACTION_EDIT_COPY:
      return navigate(caseEditorTarget(action.caseId, pages));
    case NOTICE_ACTION_SHOW_IN_MINE:
      return { kind: CASE_ACTION_KINDS.SHOW_TAB, tab: CASES_TAB_MINE };
    case NOTICE_ACTION_UNDO_ARCHIVE:
      return { kind: CASE_ACTION_KINDS.SET_ARCHIVED, caseId: action.caseId, title: '', archived: false };
    default:
      return null;
  }
}
