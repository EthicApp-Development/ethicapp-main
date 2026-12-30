// Sharing a design with other teachers, or stopping (#1553, epic #1505): a
// port of the AngularJS DesignPublicationService
// (ethicapp/frontend/assets/js/services/design-publication.service.js), with
// the dialog left to the caller.
//
// PATCH /designs/:id/toggle_public never publishes the design's case: it
// refuses with CASE_VISIBILITY_REQUIRED while the case is private (#1009).
// So sharing a design whose case is not public, or not licensed, first asks
// the teacher to publish the case (`requestCasePublication`, the case
// publication dialog), saves the case's sharing (PATCH /cases/:id/sharing),
// and then shares the design. Stopping sharing never touches the case.
import { DESIGN_REFUSAL_CODES, isDesignRefusal } from '../api/designRefusals.js';

/** What `toggleDesignSharing` resolves with, as `status`. */
export const SHARING_OUTCOMES = Object.freeze({
  PUBLIC: 'public',
  PRIVATE: 'private',
  CANCELLED: 'cancelled',
  CASE_NOT_READY: 'case_not_ready'
});

/** Whether a design with this case may be shared: no case, or a public, licensed one. */
export function isCaseReadyForPublicDesign(caseItem) {
  if (!caseItem) {
    return true;
  }
  return caseItem.visibility === 'public' && Boolean(caseItem.licenseCode);
}

/**
 * The design's case: the list's `associatedCase` when it has one, else GET
 * /designs/:id/case. Null for a design without a case.
 */
export async function loadDesignCase(design, designsApi) {
  if (!design?.caseId) {
    return null;
  }
  if (design.associatedCase) {
    return design.associatedCase;
  }
  return designsApi.designCase(design.id);
}

async function publishCaseThenDesign(design, caseItem, { designsApi, casesApi, requestCasePublication }) {
  const sharing = await requestCasePublication(caseItem);
  if (!sharing) {
    return { status: SHARING_OUTCOMES.CANCELLED, visibility: 'private', associatedCase: null };
  }
  const saved = await casesApi.updateSharing(caseItem.id, sharing);
  const associatedCase = { ...caseItem, ...saved };
  if (!isCaseReadyForPublicDesign(associatedCase)) {
    return { status: SHARING_OUTCOMES.CASE_NOT_READY, visibility: 'private', associatedCase };
  }
  const answer = await designsApi.togglePublic(design.id);
  return { status: SHARING_OUTCOMES.PUBLIC, visibility: answer.visibility, associatedCase };
}

/**
 * Shares a private design, or stops sharing a public one.
 *
 * @param {object} design - A design of GET /designs or GET /designs/:id:
 *     `{ id, visibility, caseId, associatedCase? }`.
 * @param {object} services
 * @param {object} services.designsApi - designs/api/designsApi.js.
 * @param {object} services.casesApi - designs/api/casesApi.js.
 * @param {(caseItem: object) => Promise<object|null>} services.requestCasePublication
 *     Opens the case publication dialog for the case; resolves the sharing
 *     fields to save, or null when the teacher cancels.
 * @returns {Promise<{ status: string, visibility: 'public'|'private',
 *     associatedCase: object|null }>} `associatedCase` is the case with its
 *     saved sharing when the dialog saved it, else null. Rejects with the
 *     API's error when a request fails.
 */
export async function toggleDesignSharing(design, services) {
  const { designsApi } = services;

  if (design.visibility === 'public') {
    const answer = await designsApi.togglePublic(design.id);
    return { status: SHARING_OUTCOMES.PRIVATE, visibility: answer.visibility, associatedCase: null };
  }

  const caseItem = await loadDesignCase(design, designsApi);
  if (caseItem && !isCaseReadyForPublicDesign(caseItem)) {
    return publishCaseThenDesign(design, caseItem, services);
  }

  try {
    const answer = await designsApi.togglePublic(design.id);
    return { status: SHARING_OUTCOMES.PUBLIC, visibility: answer.visibility, associatedCase: null };
  } catch (error) {
    // The list was stale: the case is private by now.
    if (caseItem && isDesignRefusal(error, DESIGN_REFUSAL_CODES.CASE_VISIBILITY_REQUIRED)) {
      return publishCaseThenDesign(design, caseItem, services);
    }
    throw error;
  }
}
