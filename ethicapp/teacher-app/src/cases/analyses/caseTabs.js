// The tabs of the case view (#1605, epic #1504), as the AngularJS
// `case-view-tabs` component orders them (#651, #1018): the case text first
// and by default, its material, one tab per analysis chosen for the case,
// then its rights. The case view (#1606) gives the fixed tabs; the analysis
// tabs come from GET /cases/:id/analyses.
//
// A tab is known by its key. An analysis tab's key is its service id, which
// is kebab-case (`ai-services-catalog.service.js`); the fixed tabs' keys
// start with "@", so they cannot collide with one.

/** The case text: the first tab, open by default. */
export const CASE_TAB_TEXT = '@text';
/** The case's videos and documents. */
export const CASE_TAB_MATERIAL = '@material';
/** The case's authors, license and rights. */
export const CASE_TAB_RIGHTS = '@rights';

/** Whether `key` names a fixed tab rather than an analysis. */
export function isFixedCaseTab(key) {
  return typeof key === 'string' && key.startsWith('@');
}

/**
 * The tab to show: `requested` when it is among `keys`, else the first tab,
 * as the AngularJS view opens the case text when the open tab goes away.
 * @param {string[]} keys - The tabs' keys, in order.
 * @param {string|null|undefined} requested
 * @returns {string|null}
 */
export function currentCaseTab(keys, requested) {
  if (keys.includes(requested)) {
    return requested;
  }
  return keys[0] ?? null;
}

/**
 * The tab a key press opens (WAI-ARIA tabs with automatic activation): the
 * arrows move to the next or previous tab, wrapping around, Home and End to
 * the first and last. Null for any other key.
 * @param {string[]} keys
 * @param {string} current
 * @param {string} key - The KeyboardEvent's `key`.
 * @returns {string|null}
 */
export function caseTabForKey(keys, current, key) {
  const index = keys.indexOf(current);
  const last = keys.length - 1;
  if (keys.length === 0) {
    return null;
  }
  switch (key) {
    case 'ArrowRight':
      return keys[index >= last ? 0 : index + 1];
    case 'ArrowLeft':
      return keys[index <= 0 ? last : index - 1];
    case 'Home':
      return keys[0];
    case 'End':
      return keys[last];
    default:
      return null;
  }
}

/**
 * The part of a tab's element ids that names it: the fixed tabs by name,
 * analyses by their service id with anything outside [A-Za-z0-9_-] replaced.
 */
export function caseTabIdPart(key) {
  if (isFixedCaseTab(key)) {
    return key.slice(1);
  }
  return `analysis-${String(key).replace(/[^A-Za-z0-9_-]/g, '_')}`;
}
