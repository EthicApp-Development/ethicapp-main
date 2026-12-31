// Where the designs area's pages lead (#1553, epic #1505): the library, the
// create page, a design's viewer and editor, and the launch wizard.
//
// Every link to the viewer, the editor and the launch wizard goes through
// these targets, so that one place decides whether a page is React or
// AngularJS. The library, the create page, the viewer and the editor are
// React routes, and their AngularJS routes redirect to them (#1561), as do
// the launch wizard's (#1581, epic #1503). The case targets are
// src/cases/caseLinks.js's, re-exported here for the designs pages: AngularJS
// until epic #1504 ports each cases page.
//
// A target is `{ kind: 'react', to }`, a router path below /teacher/, or
// `{ kind: 'angular', href }`, a full navigation, as the shell's
// `entryTarget` (src/shell/navigation.js). `DesignLink` draws one;
// `followTarget` goes to one.
import { reactHref } from '../shell/navigation.js';

export { casePageTarget, newCaseTarget } from '../cases/caseLinks.js';

function reactTarget(to) {
  return { kind: 'react', to };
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
export function designViewerTarget(designId) {
  return reactTarget(`/designs/${idSegment(designId)}`);
}

/** A design's editor. */
export function designEditorTarget(designId) {
  return reactTarget(`/designs/${idSegment(designId)}/edit`);
}

/** The launch wizard, for a design or, without one, at its first step. */
export function launchWizardTarget(designId = null) {
  return reactTarget(designId === null || designId === undefined
    ? '/activities/new'
    : `/activities/new/${idSegment(designId)}`);
}

// The full navigations, behind one object so tests can watch them.
export const browserLocation = {
  assign(href) {
    window.location.assign(href);
  }
};

/**
 * The full URL of a target, for a plain link that leaves the router (a new
 * tab, or a page outside the router): `/teacher<to>` for a React page, the
 * AngularJS URL otherwise.
 * @param {{ kind: string, to?: string, href?: string }} target
 */
export function targetHref(target) {
  return target.kind === 'react' ? reactHref(target.to) : target.href;
}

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
