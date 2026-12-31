// Where the designs area's pages lead (#1553, epic #1505): the library, the
// create page, a design's viewer and editor, and the launch wizard.
//
// Every link to the viewer, the editor and the launch wizard goes through
// these targets. The case targets are src/cases/caseLinks.js's, re-exported
// here for the designs pages.
//
// A target is a router path below /teacher/: a router `<Link to>` draws one
// and `navigate` goes to one; reactHref (src/shell/navigation.js) gives its
// full URL for a plain link that leaves the router.
export { casePageTarget, newCaseTarget } from '../cases/caseLinks.js';

function idSegment(designId) {
  return encodeURIComponent(String(designId));
}

function withQuery(path, query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

/** The library, with its URL state (`{ tab, status, q }`). */
export function designsLibraryTarget(query = {}) {
  return withQuery('/designs', query);
}

/** The create page, with a case to preselect (`{ caseId }`). */
export function newDesignTarget(query = {}) {
  return withQuery('/designs/new', query);
}

/** A design's viewer. */
export function designViewerTarget(designId) {
  return `/designs/${idSegment(designId)}`;
}

/** A design's editor. */
export function designEditorTarget(designId) {
  return `/designs/${idSegment(designId)}/edit`;
}

/** The launch wizard, for a design or, without one, at its first step. */
export function launchWizardTarget(designId = null) {
  return designId === null || designId === undefined
    ? '/activities/new'
    : `/activities/new/${idSegment(designId)}`;
}

// A full navigation, for a page outside the router (the dashboard bar's
// ActivityControls without `openTarget`), behind one object so tests can
// watch it.
export const browserLocation = {
  assign(href) {
    window.location.assign(href);
  }
};
