// The notices of the case library and the case view (#1602, epic #1504):
// what the delete dialog lists, and the notices after a duplicate, an
// archive, a restore, a delete or an import, or why one failed. They are
// the AngularJS pages' (case-action-feedback.js, through
// @ethicapp/teacher-helpers): `{ messageKey, params, tone, actions }`, shown
// one at a time for NOTICE_TIMEOUT_MS; a notice's links carry the case's id
// as `caseId` (caseNoticeActionPlan in caseActions.js says what each does).
// The title is a parameter, rendered as text.
//
// The helper reads a refusal as AngularJS's $http rejects it (`status`,
// `data.code`); the failures below read the React client's ApiError
// (`status`, `code`) and hand the helper that shape. Pass refusals through
// them, not to the helper directly: an ApiError given to the helper always
// gets the generic message.
import {
  deleteFailureNotice as helperDeleteFailureNotice,
  importFailureNotice as helperImportFailureNotice,
  isCodedDeleteRefusal as helperIsCodedDeleteRefusal
} from '@ethicapp/teacher-helpers/case-action-feedback.js';

export {
  DELETE_CHOICE_ARCHIVE,
  DELETE_CHOICE_CANCEL,
  DELETE_CHOICE_DELETE,
  NOTICE_ACTION_EDIT_COPY,
  NOTICE_ACTION_SHOW_IN_MINE,
  NOTICE_ACTION_UNDO_ARCHIVE,
  NOTICE_TIMEOUT_MS,
  NOTICE_TONE_DANGER,
  NOTICE_TONE_SUCCESS,
  archiveFailureNotice,
  archiveNotice,
  caseTitle,
  deleteChoiceOf,
  deleteNotice,
  deleteRefusalOf,
  designsLosingCase,
  duplicateFailureNotice,
  duplicateNotice,
  findCaseTitle,
  importNotice,
  restoreFailureNotice,
  restoreNotice
} from '@ethicapp/teacher-helpers/case-action-feedback.js';

// The refusal of POST /cases/:id/import when the case stopped being shared.
const CASE_NOT_IMPORTABLE = 'CASE_NOT_IMPORTABLE';

// An ApiError (or any error) in the shape of an $http rejection.
function httpRejection(error) {
  const status = Number.isInteger(error?.status) ? error.status : null;
  const code = typeof error?.code === 'string' ? error.code : null;
  return { status, data: { code } };
}

/**
 * After a delete failed (casesApi.remove): the notice, and whether the
 * page's lists were stale and must be loaded again. A coded refusal (404
 * CASE_NOT_FOUND, 409 CASE_USED_BY_LAUNCHED_ACTIVITY or
 * CASE_USED_BY_OTHER_TEACHERS) says why, and the lists, or the case view,
 * are loaded again so the case leaves them or its menu shows the reason.
 * @param {unknown} error - What casesApi.remove rejected with.
 * @returns {{ notice: object, reload: boolean }}
 */
export function deleteFailure(error) {
  const rejection = httpRejection(error);
  return {
    notice: helperDeleteFailureNotice(rejection),
    reload: helperIsCodedDeleteRefusal(rejection)
  };
}

/**
 * After an import failed (casesApi.importCase): the notice, and whether the
 * shared cases must be loaded again. A case that stopped being shared (403
 * CASE_NOT_IMPORTABLE) says so, and its row leaves "Shared by others" once
 * the list is loaded again.
 * @param {unknown} error - What casesApi.importCase rejected with.
 * @returns {{ notice: object, reload: boolean }}
 */
export function importFailure(error) {
  const rejection = httpRejection(error);
  return {
    notice: helperImportFailureNotice(rejection),
    reload: rejection.data.code === CASE_NOT_IMPORTABLE
  };
}
