// Where the designs area's pages lead (#1553, epic #1505): the library, the
// create page, a design's viewer and editor, and the launch wizard.
//
// Every link to the viewer, the editor and the launch wizard goes through
// these targets, so that one place decides whether a page is React or
// AngularJS. The viewer (#1554) is a React route; the editor (#1555) lands in
// parallel with the library, and until it merges its flag below is false
// and its links are the AngularJS hash route. Turning a flag on points every
// link at the React route. The launch wizard stays in AngularJS until its own
// epic.
//
// A target is `{ kind: 'react', to }`, a router path below /teacher/, or
// `{ kind: 'angular', href }`, a full navigation, as the shell's
// `entryTarget` (src/shell/navigation.js). `DesignLink` draws one;
// `followTarget` goes to one.
import { angularHref } from '../shell/navigation.js';

/** Which of the area's pages are React routes; the others are AngularJS. */
export const REACT_DESIGN_PAGES = Object.freeze({
  viewer: true,
  editor: false,
  launchWizard: false
});

function reactTarget(to) {
  return { kind: 'react', to };
}

function angularTarget(route) {
  return { kind: 'angular', href: angularHref(route) };
}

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
  return reactTarget(withQuery('/designs', query));
}

/** The create page, with a case to preselect (`{ caseId }`). */
export function newDesignTarget(query = {}) {
  return reactTarget(withQuery('/designs/new', query));
}

/** A design's viewer. */
export function designViewerTarget(designId, pages = REACT_DESIGN_PAGES) {
  const route = `/designs/${idSegment(designId)}`;
  return pages.viewer ? reactTarget(route) : angularTarget(route);
}

/** A design's editor. */
export function designEditorTarget(designId, pages = REACT_DESIGN_PAGES) {
  const route = `/designs/${idSegment(designId)}/edit`;
  return pages.editor ? reactTarget(route) : angularTarget(route);
}

/** The launch wizard, for a design or, without one, at its first step. */
export function launchWizardTarget(designId = null, pages = REACT_DESIGN_PAGES) {
  const route = designId === null || designId === undefined
    ? '/activities/new'
    : `/activities/new/${idSegment(designId)}`;
  return pages.launchWizard ? reactTarget(route) : angularTarget(route);
}

/** A case's page, still in AngularJS (epic #1504 ports it). */
export function casePageTarget(caseId) {
  return angularTarget(`/cases/${encodeURIComponent(String(caseId))}`);
}

/** The new case page, still in AngularJS. */
export function newCaseTarget() {
  return angularTarget('/cases/new');
}

// The full navigations, behind one object so tests can watch them.
export const browserLocation = {
  assign(href) {
    window.location.assign(href);
  }
};

/**
 * Goes to a target: through the router for a React page, by a full
 * navigation otherwise.
 * @param {{ kind: string, to?: string, href?: string }} target
 * @param {(to: string) => void} navigate - The router's `useNavigate()`.
 */
export function followTarget(target, navigate) {
  if (target.kind === 'react') {
    navigate(target.to);
    return;
  }
  browserLocation.assign(target.href);
}
