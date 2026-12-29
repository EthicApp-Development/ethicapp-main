// Where the design viewer leads (#1554, epic #1505), in one place. The
// editor, the launch wizard, the library and the cases are still AngularJS
// pages, under `/home#!`; each moves to its React route when its port
// merges (the editor with sub-issue 07, the library with 05, the launch
// wizard with epic #1503). Paths without `/home` are React routes, relative
// to the app's base.

const LEGACY_PREFIX = '/home#!';

function idSegment(id) {
  return encodeURIComponent(String(id));
}

export const designLinks = Object.freeze({
  /** The design editor (`#!/designs/:id/edit`). */
  editor: (designId) => `${LEGACY_PREFIX}/designs/${idSegment(designId)}/edit`,
  /** The launch wizard with the design chosen (`#!/activities/new/:id`). */
  launch: (designId) => `${LEGACY_PREFIX}/activities/new/${idSegment(designId)}`,
  /** The designs library (`#!/designs`). */
  library: () => `${LEGACY_PREFIX}/designs`,
  /** A case's page (`#!/cases/:id`). */
  case: (caseId) => `${LEGACY_PREFIX}/cases/${idSegment(caseId)}`,
  /** Another design's viewer: this page's React route. */
  viewer: (designId) => `/designs/${idSegment(designId)}`
});

/** Whether a link leads out of the React app, to an AngularJS page. */
export function isLegacyLink(url) {
  return typeof url === 'string' && url.startsWith('/home');
}
