// The notices that follow a row action (#1578, epic #1503): "Código
// copiado", "Se archivó" with "Deshacer" and "Ver Archivadas", "Se restauró"
// with "Ver en Terminadas", and why an action failed. They are the
// AngularJS pages' (helpers/activity-action-feedback.js, through
// `@ethicapp/teacher-helpers`): `{ messageKey, params, tone, actions }`,
// shown one at a time for NOTICE_TIMEOUT_MS. The title is a parameter,
// rendered as text.
//
// The helper reads a refusal as AngularJS's $http rejects (`status`,
// `data.code`); archiveChangeFailure reads the React client's ApiError
// (`status`, `code`) and hands the helper that shape.
import {
  NOTICE_ACTION_SHOW_ARCHIVED,
  NOTICE_ACTION_SHOW_FINISHED,
  NOTICE_ACTION_UNDO_ARCHIVE,
  archiveChangeFailureNotice,
  archiveNotice,
  restoreNotice
} from '@ethicapp/teacher-helpers/activity-action-feedback.js';
import { ACTIVITY_TAB_ARCHIVED, ACTIVITY_TAB_FINISHED } from '@ethicapp/teacher-helpers/activities-table.js';

export {
  ACTIVITY_NOT_FINISHED,
  NOTICE_ACTION_SHOW_ARCHIVED,
  NOTICE_ACTION_SHOW_FINISHED,
  NOTICE_ACTION_UNDO_ARCHIVE,
  NOTICE_TIMEOUT_MS,
  NOTICE_TONE_DANGER,
  NOTICE_TONE_SUCCESS,
  codeCopiedNotice,
  copyFailureNotice
} from '@ethicapp/teacher-helpers/activity-action-feedback.js';

/**
 * The notice after an archive or a restore. Its tab link is left out on the
 * tab it opens: no "Ver Archivadas" on Archivadas, no "Ver en Terminadas" on
 * Terminadas. Without a tab (`currentTab` null) both appear; the home passes
 * Terminadas, as the AngularJS home did (#1584).
 */
export function archiveChangeNotice({ sessionId, title, archived, currentTab = null }) {
  return archived
    ? archiveNotice(sessionId, title, { showArchived: currentTab !== ACTIVITY_TAB_ARCHIVED })
    : restoreNotice(sessionId, title, { showFinished: currentTab !== ACTIVITY_TAB_FINISHED });
}

/**
 * After an archive or a restore failed: the notice, and whether the list is
 * stale and must be loaded again. The server answers 409 (archiving an
 * activity that is not finished, ACTIVITY_NOT_FINISHED) when the list no
 * longer matches it.
 * @param {unknown} error - What activitiesApi.archive rejected with.
 * @param {boolean} archived - Whether it was an archive.
 * @returns {{ notice: object, reload: boolean }}
 */
export function archiveChangeFailure(error, archived) {
  const status = Number.isInteger(error?.status) ? error.status : null;
  const code = typeof error?.code === 'string' ? error.code : null;
  return {
    notice: archiveChangeFailureNotice({ status, data: { code } }, archived === true),
    reload: status === 409
  };
}

/**
 * What a notice's link does: "Deshacer" restores the activity just archived
 * (`set-archived`, as a row action does), "Ver Archivadas" and "Ver en
 * Terminadas" open that tab of the Activities page (`show-tab`). Null for
 * anything else.
 */
export function noticeActionPlan(action) {
  switch (action?.id) {
    case NOTICE_ACTION_UNDO_ARCHIVE:
      return { kind: 'set-archived', sessionId: action.sessionId, title: action.title ?? '', archived: false };
    case NOTICE_ACTION_SHOW_ARCHIVED:
      return { kind: 'show-tab', tab: ACTIVITY_TAB_ARCHIVED };
    case NOTICE_ACTION_SHOW_FINISHED:
      return { kind: 'show-tab', tab: ACTIVITY_TAB_FINISHED };
    default:
      return null;
  }
}
