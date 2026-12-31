// Old links into the AngularJS teacher app, `/home#!<route>` (#1622, epic
// #1506): bookmarks, links in e-mails, and the `{ kind: 'angular' }` targets
// and `angularRoute` entries that src/shell/navigation.js still builds.
// `GET /home` answers `302 /teacher/` (backend/controllers/teacher-home.js),
// and the browser keeps the fragment across a redirect whose Location has
// none, so such a link arrives as `/teacher/#!<route>`. Before the router
// reads the URL, `replaceLegacyHashUrl` replaces it with the React route the
// fragment names, with `history.replaceState`: no history entry is added, so
// "Back" returns to the page before the link.
//
// A hash route keeps its path, named parameters, query and anchor
// (`#!/cases/7?tab=x#y` → `/teacher/cases/7?tab=x#y`).

// The fragment of an AngularJS hash route: ngRoute's hashbang prefix.
export const LEGACY_HASH_PREFIX = '#!';

// The teacher's home, where sign-in lands. A bare `#!` is the empty route,
// which ngRoute sent to `/` as well.
export const HOME_ROUTE = '/';

// The Activities page; its query (`?tab=`, `?status=`, `?q=`) is kept.
export const ACTIVITIES_PAGE_ROUTE = '/activities';
// The launch wizard, at its first step or for a design.
export const LAUNCH_WIZARD_ROUTE = '/activities/new';
export const LAUNCH_WIZARD_DESIGN_ROUTE = '/activities/new/:designId';
// The activity dashboard.
export const ACTIVITY_DASHBOARD_ROUTE = '/activities/:id';
// An activity's reports page. Its AngularJS route was
// `/activities/:session_id/reports`; a route matches by its shape, so the
// entry names the parameter as the React route does.
export const ACTIVITY_REPORTS_ROUTE = '/activities/:id/reports';

// The designs area: the library, the create page, a design's viewer and its
// editor.
export const DESIGNS_LIBRARY_ROUTE = '/designs';
export const NEW_DESIGN_ROUTE = '/designs/new';
export const DESIGN_VIEWER_ROUTE = '/designs/:id';
export const DESIGN_EDITOR_ROUTE = '/designs/:id/edit';

// The profile page, with the takeout sections.
export const PROFILE_PAGE_ROUTE = '/profile';

// The case library; its query (`?tab=`, `?status=`, `?q=`) is kept.
export const CASES_LIBRARY_ROUTE = '/cases';
// The new case page, a case's editor and a case's view. The static `new`
// comes before a case's `:id`, since the first entry that matches wins.
export const NEW_CASE_ROUTE = '/cases/new';
export const CASE_EDITOR_ROUTE = '/cases/:id/edit';
export const CASE_VIEW_ROUTE = '/cases/:id';

/**
 * The AngularJS hash routes that became React pages, as
 * `{ hashRoute, reactRoute }`:
 * - `hashRoute`: the route after `#!`, as ngRoute registered it
 *   (`/designs/:id`);
 * - `reactRoute`: the React route below /teacher/ that replaces it, with the
 *   same named parameters (`/designs/:id`).
 * The first entry that matches wins.
 */
export const LEGACY_HASH_ROUTES = Object.freeze([
  HOME_ROUTE,
  ACTIVITIES_PAGE_ROUTE,
  LAUNCH_WIZARD_ROUTE,
  LAUNCH_WIZARD_DESIGN_ROUTE,
  ACTIVITY_DASHBOARD_ROUTE,
  ACTIVITY_REPORTS_ROUTE,
  DESIGNS_LIBRARY_ROUTE,
  NEW_DESIGN_ROUTE,
  DESIGN_VIEWER_ROUTE,
  DESIGN_EDITOR_ROUTE,
  PROFILE_PAGE_ROUTE,
  CASES_LIBRARY_ROUTE,
  NEW_CASE_ROUTE,
  CASE_EDITOR_ROUTE,
  CASE_VIEW_ROUTE
].map((route) => Object.freeze({ hashRoute: route, reactRoute: route })));

// The AngularJS error pages, `/error/:errorCode` and
// `/error/:errorCode/:backSteps`. The React app has no error route, so they
// open the home.
const ERROR_ROUTE = /^\/error(?:\/|$)/;

const PARAMETER = /^:(\w+)$/;

/**
 * The parts of an AngularJS hash route, or null when `hash` is not one:
 * `#!/cases/7?tab=x#y` → `{ path: '/cases/7', search: '?tab=x', anchor: '#y' }`.
 * The parts stay as the URL has them, percent-encoded.
 * @param {string} hash a location's `hash`
 * @returns {{ path: string, search: string, anchor: string } | null}
 */
export function parseLegacyHash(hash) {
  if (typeof hash !== 'string' || !hash.startsWith(LEGACY_HASH_PREFIX)) {
    return null;
  }
  const route = hash.slice(LEGACY_HASH_PREFIX.length);
  const anchorAt = route.indexOf('#');
  const anchor = anchorAt === -1 ? '' : route.slice(anchorAt);
  const withSearch = anchorAt === -1 ? route : route.slice(0, anchorAt);
  const searchAt = withSearch.indexOf('?');
  const search = searchAt === -1 ? '' : withSearch.slice(searchAt);
  const path = searchAt === -1 ? withSearch : withSearch.slice(0, searchAt);
  return {
    path: path.startsWith('/') ? path : `/${path}`,
    search: search === '?' ? '' : search,
    anchor: anchor === '#' ? '' : anchor
  };
}

// The named parameters of `path` for `route`, as the URL has them, or null
// when `route` does not match it. One trailing slash is ignored, as ngRoute
// sent `/cases/` to `/cases`.
function matchRoute(route, path) {
  const trimmed = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  const routeSegments = route.split('/');
  const pathSegments = trimmed.split('/');
  if (routeSegments.length !== pathSegments.length) {
    return null;
  }
  const params = {};
  for (const [index, segment] of routeSegments.entries()) {
    const parameter = PARAMETER.exec(segment);
    if (parameter) {
      if (pathSegments[index] === '') {
        return null;
      }
      params[parameter[1]] = pathSegments[index];
    } else if (segment !== pathSegments[index]) {
      return null;
    }
  }
  return params;
}

function fillRoute(route, params) {
  return route.split('/')
    .map((segment) => {
      const parameter = PARAMETER.exec(segment);
      return parameter ? params[parameter[1]] : segment;
    })
    .join('/');
}

/**
 * The React route, below /teacher/ and with its query and anchor, that an
 * AngularJS hash route names, or null when `hash` is not one.
 * - A route of the table gives its React route, with its parameters.
 * - An error page (`/error/404`) gives the home, without its query.
 * - Any other route keeps its path, so that the router handles it as any
 *   path below /teacher/: a path no page holds opens the home.
 * @param {string} hash a location's `hash`
 * @param {ReadonlyArray<{ hashRoute: string, reactRoute: string }>} [routes]
 * @returns {string | null}
 */
export function reactRouteForLegacyHash(hash, routes = LEGACY_HASH_ROUTES) {
  const parsed = parseLegacyHash(hash);
  if (!parsed) {
    return null;
  }
  const { path, search, anchor } = parsed;
  if (ERROR_ROUTE.test(path)) {
    return HOME_ROUTE;
  }
  for (const { hashRoute, reactRoute } of routes) {
    const params = matchRoute(hashRoute, path);
    if (params) {
      return `${fillRoute(reactRoute, params)}${search}${anchor}`;
    }
  }
  return `${path}${search}${anchor}`;
}

/**
 * Replaces a URL of the app whose fragment is an AngularJS hash route with the
 * React URL it names, without a new history entry. Call it before the router
 * reads the location.
 * @param {{ location: Location, history: History, basename: string }} browser
 *   the window's location and history, and the router's basename
 *   (`/teacher`)
 * @returns {string | null} the new URL, or null when the URL stays
 */
export function replaceLegacyHashUrl({ location, history, basename }) {
  const route = reactRouteForLegacyHash(location.hash);
  if (route === null) {
    return null;
  }
  // The hash route is only ever a path below the basename: a route that
  // resolves outside it (`/../home`) opens the home.
  let url = new URL(`${basename}${route}`, location.origin);
  if (url.origin !== location.origin
      || (url.pathname !== basename && !url.pathname.startsWith(`${basename}/`))) {
    url = new URL(`${basename}${HOME_ROUTE}`, location.origin);
  }
  const target = `${url.pathname}${url.search}${url.hash}`;
  history.replaceState(null, '', target);
  return target;
}
