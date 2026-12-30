// What the saving controller does with a failed save (#1556, epic #1505).
//
// The AngularJS editor maps the same refusals in
// ethicapp/frontend/assets/js/helpers/design-save-errors.js, whose message
// keys this reuses: designSaveErrorMessageKey() reads `{ status, data }` as
// AngularJS's $http rejects, and the teacher app's ApiError keeps the same
// answer as `{ status, body }`.
//
// - 409 DESIGN_CHANGED (#1438): the design changed since the editor loaded
//   it. Saving stops and the editor becomes read-only until it reloads.
// - A network failure, an outage (502, 503, 504, or the edge's
//   "unavailable") or another 5xx: the same save is tried again later.
// - 404 CASE_NOT_AVAILABLE (#924): the editor clears the case, as AngularJS
//   does, and saves without it.
// - 409 DESIGN_CASE_LOCKED (epic #1364): the editor puts back the stored case
//   and language, locks them, and saves the rest.
// - Anything else (INVALID_DESIGN_DOCUMENT, INVALID_SERVICE_CONFIGURATION,
//   MISSING_CASE_INPUTS, an expired session, an answer of another shape):
//   nothing is saved, the editor says why, and the next change tries again.
import { designSaveErrorMessageKey } from '@ethicapp/teacher-helpers/design-save-errors.js';
import { API_ERROR_KINDS, isApiError } from '../../../api/apiError.js';
import { DESIGN_REFUSAL_CODES, designRefusalOf } from '../../api/designRefusals.js';

export const SAVE_FAILURES = Object.freeze({
  CONFLICT: 'conflict',
  RETRY: 'retry',
  CASE_NOT_AVAILABLE: 'case-not-available',
  CASE_LOCKED: 'case-locked',
  REFUSED: 'refused'
});

// The bar's text after a refused case or language: the editor saves the
// rest by itself, so it does not ask the teacher to save again as
// AngularJS's save_design_case_locked does.
export const CASE_LOCKED_MESSAGE_KEY = 'design_editor_saving_case_locked';

function isRetryable(error) {
  if (!isApiError(error)) {
    return false;
  }
  if (error.kind === API_ERROR_KINDS.NETWORK || error.kind === API_ERROR_KINDS.UNAVAILABLE) {
    return true;
  }
  return error.kind === API_ERROR_KINDS.APPLICATION && Number.isInteger(error.status) && error.status >= 500;
}

function messageKeyOf(error) {
  return designSaveErrorMessageKey(isApiError(error) ? { status: error.status, data: error.body } : null);
}

/**
 * What to do with a save that rejected with `error`.
 * @param {unknown} error
 * @returns {{ kind: string, messageKey: string|null, refusal: object|null }}
 *     `kind` one of SAVE_FAILURES; `refusal` what designRefusalOf() reads
 *     (its `errors` for INVALID_DESIGN_DOCUMENT, INVALID_SERVICE_CONFIGURATION
 *     and MISSING_CASE_INPUTS, its `contentRevision` for DESIGN_CHANGED).
 */
export function saveFailureOf(error) {
  const refusal = designRefusalOf(error);
  switch (refusal?.code) {
    case DESIGN_REFUSAL_CODES.DESIGN_CHANGED:
      return { kind: SAVE_FAILURES.CONFLICT, messageKey: messageKeyOf(error), refusal };
    case DESIGN_REFUSAL_CODES.CASE_NOT_AVAILABLE:
      return { kind: SAVE_FAILURES.CASE_NOT_AVAILABLE, messageKey: messageKeyOf(error), refusal };
    case DESIGN_REFUSAL_CODES.DESIGN_CASE_LOCKED:
      return { kind: SAVE_FAILURES.CASE_LOCKED, messageKey: CASE_LOCKED_MESSAGE_KEY, refusal };
    case undefined:
      if (isRetryable(error)) {
        return { kind: SAVE_FAILURES.RETRY, messageKey: null, refusal: null };
      }
      return { kind: SAVE_FAILURES.REFUSED, messageKey: messageKeyOf(error), refusal: null };
    default:
      return { kind: SAVE_FAILURES.REFUSED, messageKey: messageKeyOf(error), refusal };
  }
}
