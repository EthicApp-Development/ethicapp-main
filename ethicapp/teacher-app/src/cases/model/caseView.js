// What the case view (cases/view/, #1606) shows of a case (#1602, epic
// #1504), built by the plain helper caseViewBuilder.js.
//
// `caseViewModel` is the helper's buildCaseView with what the page works
// out around it (who the teacher is, and their copy of another teacher's
// case), and with targets in place of the helper's full URLs (`href`):
//
// - `newDesign.target`: the design form with the case (designLinks.js), for
//   the helper's `href`;
// - `primary.target` of "Imported · View copy": the copy's page
//   (caseLinks.js);
// - `uses.designs[].target`: each design's viewer (designLinks.js).
//
// The rest is the helper's: `id`, `title`, `authors`, `createdOn`,
// `isAuthor`, `statusInfo`, `primary` and `menu` (each action `{ id, key,
// icon, danger, disabled, reason }`; caseActionPlan in caseActions.js says
// what it does), `chips`, `uses` (null without GET /cases/:id/uses),
// `rights` and `materialCount`. Labels are translation keys with their
// parameters, or plain `text`. The menu's "Open PDF"
// (CASE_VIEW_ACTION_OPEN_PDF, #1641) keeps its `href`: the protected PDF is
// served outside the router, so the menu draws it as a link.
import { findImportedCopy, importedCopiesBySource } from './caseStatus.js';
import { languageNamesByCode } from './casesTable.js';
import { buildCaseView, isCaseAuthor } from './caseViewBuilder.js';
import { designViewerTarget, newDesignTarget } from '../../designs/designLinks.js';
import { casePageTarget } from '../caseLinks.js';

export {
  CASE_VIEW_ACTION_IMPORT,
  CASE_VIEW_ACTION_OPEN_PDF,
  CASE_VIEW_ACTION_VIEW_COPY
} from './caseViewBuilder.js';

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * The teacher's copy of another teacher's case, among their own and archived
 * cases (casesApi.own() and archived()), or null. The view offers "Imported ·
 * View copy" for it instead of "Import".
 * @param {object} caseItem - GET /cases/:id.
 * @param {object[]} ownCases - The teacher's own and archived cases.
 */
export function importedCopyOf(caseItem, ownCases) {
  return findImportedCopy(caseItem, importedCopiesBySource(listOf(ownCases)));
}

// An action or a design with a target in place of the helper's URL.
function withTarget(item, target) {
  const copy = { ...item, target };
  delete copy.href;
  return copy;
}

function primaryWithTarget(primary) {
  if (!primary || primary.copyId === undefined || primary.copyId === null) {
    return primary;
  }
  return withTarget(primary, casePageTarget(primary.copyId));
}

function usesWithTargets(uses) {
  if (!uses) {
    return null;
  }
  return {
    ...uses,
    designs: uses.designs.map((design) => withTarget(design, designViewerTarget(design.id)))
  };
}

/**
 * Everything the case view shows of a case.
 * @param {object} input
 * @param {object} input.caseItem - GET /cases/:id (casesApi.byId).
 * @param {object|null} [input.uses] - GET /cases/:id/uses, or null when it
 *     failed: the view still shows the case, and a case in use stays locked
 *     by the case's own `hasLaunchedDesignActivity`.
 * @param {object|null} [input.profile] - GET /users/profile; without it the
 *     uses answer tells whether the teacher is the author.
 * @param {object[]} [input.ownCases] - The teacher's own and archived cases,
 *     where the copy of another teacher's case is found; the author's view
 *     needs none.
 * @param {object[]} [input.languages] - GET /languages, for the language
 *     chip; without it the chip shows the language's code.
 * @param {object[]} [input.licenses] - GET /licenses (casesApi.licenses),
 *     for the rights tab's license name and link.
 * @param {string} [input.uiLanguage] - "es_CL" or "en_US", for `createdOn`.
 */
export function caseViewModel({
  caseItem,
  uses = null,
  profile = null,
  ownCases = [],
  languages = [],
  licenses = [],
  uiLanguage = 'en_US'
}) {
  const isAuthor = isCaseAuthor(caseItem, profile, uses);
  const view = buildCaseView({
    caseItem,
    uses,
    isAuthor,
    importedCopy: isAuthor ? null : importedCopyOf(caseItem, ownCases),
    languageNames: languageNamesByCode(languages),
    licenses: listOf(licenses),
    uiLanguage
  });
  return {
    ...view,
    newDesign: view.newDesign ? withTarget(view.newDesign, newDesignTarget({ caseId: view.id })) : null,
    primary: primaryWithTarget(view.primary),
    uses: usesWithTargets(view.uses)
  };
}
