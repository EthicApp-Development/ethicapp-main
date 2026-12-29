// The coded refusals of the designs area's endpoints (#1552, epic #1505).
//
// The API modules reject with the client's ApiError (src/api/apiError.js),
// which keeps the answer's status, `code` and body. designRefusalOf() reads a
// known refusal out of it, with the fields its code carries, so the pages
// decide what to show by code. The AngularJS editor reads the same codes in
// ethicapp/frontend/assets/js/helpers/design-save-errors.js.
//
// Where each one comes from (ethicapp/backend/):
// - DESIGN_CHANGED, 409: PATCH /designs/:id with an `expectedContentRevision`
//   that is no longer the design's (#1438). Nothing was saved; the answer
//   carries the stored `contentRevision`. POST
//   /designs/:id/analyses/:serviceId/generate answers it too, without a
//   revision, when a save changed the design while it prepared the input.
// - DESIGN_CASE_LOCKED, 409: a save that changes the case or the language of
//   a design that has activities (epic #1364).
// - DESIGN_IN_USE, 409: DELETE /designs/:id of a design an activity uses.
// - DESIGN_CASE_NOT_IMPORTABLE, 409: POST /designs/:id/duplicate of a design
//   whose case the teacher may no longer copy.
// - CASE_VISIBILITY_REQUIRED, 409: publishing a design (toggle_public, or a
//   save with `visibility: "public"`) whose case is private.
// - CASE_NOT_AVAILABLE, 404: a create, a save or a case inputs check with a
//   case the teacher may not pick (#924).
// - MISSING_CASE_INPUTS, 400: a service needs a case analysis that is not
//   ready (#1220): `errors` lists what is missing, with `warnings`.
// - INVALID_SERVICE_CONFIGURATION, 400: a service setting does not match its
//   descriptor (#731): `errors`, with `warnings`.
// - INVALID_DESIGN_DOCUMENT, 400: not a well-formed ethicapp-design/v2
//   document (#1325): `errors`, each `{ code, path, phaseKey?, itemKey? }`.
// - INVALID_EXPECTED_CONTENT_REVISION, 400: `expectedContentRevision` is not
//   a positive integer.
// - DESIGN_ANALYSIS_PROCESSING (409), DESIGN_ANALYSIS_NOT_APPLICABLE (409),
//   DESIGN_ANALYSIS_SERVICE_DISABLED (503) and
//   DESIGN_ANALYSIS_DOCUMENT_INVALID (400, with `details`): the design
//   analyses routes (controllers/design-analyses.js).
import { isApiError } from '../../api/apiError.js';

export const DESIGN_REFUSAL_CODES = Object.freeze({
  DESIGN_CHANGED: 'DESIGN_CHANGED',
  DESIGN_CASE_LOCKED: 'DESIGN_CASE_LOCKED',
  DESIGN_IN_USE: 'DESIGN_IN_USE',
  DESIGN_CASE_NOT_IMPORTABLE: 'DESIGN_CASE_NOT_IMPORTABLE',
  CASE_VISIBILITY_REQUIRED: 'CASE_VISIBILITY_REQUIRED',
  CASE_NOT_AVAILABLE: 'CASE_NOT_AVAILABLE',
  MISSING_CASE_INPUTS: 'MISSING_CASE_INPUTS',
  INVALID_SERVICE_CONFIGURATION: 'INVALID_SERVICE_CONFIGURATION',
  INVALID_DESIGN_DOCUMENT: 'INVALID_DESIGN_DOCUMENT',
  INVALID_EXPECTED_CONTENT_REVISION: 'INVALID_EXPECTED_CONTENT_REVISION',
  DESIGN_ANALYSIS_PROCESSING: 'DESIGN_ANALYSIS_PROCESSING',
  DESIGN_ANALYSIS_NOT_APPLICABLE: 'DESIGN_ANALYSIS_NOT_APPLICABLE',
  DESIGN_ANALYSIS_SERVICE_DISABLED: 'DESIGN_ANALYSIS_SERVICE_DISABLED',
  DESIGN_ANALYSIS_DOCUMENT_INVALID: 'DESIGN_ANALYSIS_DOCUMENT_INVALID'
});

const KNOWN_CODES = new Set(Object.values(DESIGN_REFUSAL_CODES));

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

// The fields each code carries beyond its code, status and message.
function detailsOf(code, body) {
  switch (code) {
    case DESIGN_REFUSAL_CODES.DESIGN_CHANGED: {
      const revision = body?.contentRevision;
      return { contentRevision: Number.isSafeInteger(revision) && revision >= 1 ? revision : null };
    }
    case DESIGN_REFUSAL_CODES.MISSING_CASE_INPUTS:
    case DESIGN_REFUSAL_CODES.INVALID_SERVICE_CONFIGURATION:
      return { errors: listOf(body?.errors), warnings: listOf(body?.warnings) };
    case DESIGN_REFUSAL_CODES.INVALID_DESIGN_DOCUMENT:
      return { errors: listOf(body?.errors) };
    case DESIGN_REFUSAL_CODES.DESIGN_ANALYSIS_DOCUMENT_INVALID:
      return { errors: listOf(body?.details) };
    default:
      return {};
  }
}

/**
 * The known refusal an API call rejected with, or null for any other failure
 * (a network failure, an expired session, a refusal without a known code, a
 * programming error).
 * @param {unknown} error
 * @returns {null | { code: string, status: number|null, message: string,
 *     contentRevision?: number|null, errors?: object[], warnings?: object[] }}
 */
export function designRefusalOf(error) {
  if (!isApiError(error) || !KNOWN_CODES.has(error.code)) {
    return null;
  }
  return {
    code: error.code,
    status: error.status,
    message: error.message,
    ...detailsOf(error.code, error.body)
  };
}

/** Whether the call was refused with `code`. */
export function isDesignRefusal(error, code) {
  return designRefusalOf(error)?.code === code;
}
