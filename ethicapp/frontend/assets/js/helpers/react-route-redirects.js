// Redirects from AngularJS hash routes to the React teacher app under
// /teacher/ (#1511, epic #1501). When a route is ported to React, its entry
// here sends `/home#!/<route>` to the React URL with location.replace, so that
// bookmarks, links in emails and the AngularJS sidebar's own links keep
// working. teacher-routes.js registers the entries after its own routes, so
// each one replaces the AngularJS route of the same path.
//
// A port also points the section's entry in the React shell's navigation map
// (ethicapp/teacher-app/src/shell/navigation.js) at its React route.

export const TEACHER_APP_BASE_PATH = "/teacher";

// The teacher's home (epic #1503, #1584), in React since 08/09 at /teacher/,
// where sign-in lands. A bare /home has the empty route, which ngRoute sends
// to "/" (its trailing-slash redirect), so it ends here too.
export const HOME_ROUTE = "/";

// The Activities page (epic #1503, #1579), in React since 03/09; its query
// (`?tab=`, `?status=`, `?q=`) is kept.
export const ACTIVITIES_PAGE_ROUTE = "/activities";

// The activity dashboard (epic #1502, #1535), in React since 12/12.
export const ACTIVITY_DASHBOARD_ROUTE = "/activities/:id";

// An activity's reports page (epic #1503, #1580). Its AngularJS route was
// `/activities/:session_id/reports`; ngRoute matches a route by its shape,
// not by its parameter names, so the redirect registers it with the React
// route's `:id` and fills that parameter.
export const ACTIVITY_REPORTS_ROUTE = "/activities/:id/reports";
// The launch wizard (epic #1503, #1581), for a design or at its first step.
export const LAUNCH_WIZARD_ROUTE = "/activities/new";
export const LAUNCH_WIZARD_DESIGN_ROUTE = "/activities/new/:designId";

// The designs area (epic #1505, #1561): the library, the create page, a
// design's viewer and its editor, in React since 13/13.
export const DESIGNS_LIBRARY_ROUTE = "/designs";
export const NEW_DESIGN_ROUTE = "/designs/new";
export const DESIGN_VIEWER_ROUTE = "/designs/:id";
export const DESIGN_EDITOR_ROUTE = "/designs/:id/edit";

// The profile page, with the takeout sections (epic #1503, #1583), in React
// since 07/09.
export const PROFILE_PAGE_ROUTE = "/profile";

/**
 * The ported routes, as `{ angularRoute, reactRoute }`:
 * - `angularRoute`: the ngRoute path, as in teacher-routes.js
 *   (`/designs/:id`);
 * - `reactRoute`: the React route below /teacher/, with the same named
 *   parameters (`/designs/:id`).
 * The query of the AngularJS URL is kept.
 */
export const REACT_ROUTE_REDIRECTS = Object.freeze([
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
].map(route => Object.freeze({ angularRoute: route, reactRoute: route })));

// `:name`, and ngRoute's `:name?` and `:name*`.
const ROUTE_PARAMETER = /:(\w+)[?*]?/g;

function appendSearch(params, name, value) {
    if (value === undefined || value === null || value === false) {
        return;
    }
    // $location.search() gives `true` for a parameter without a value.
    params.append(name, value === true ? "" : String(value));
}

/**
 * The React URL of a ported route, for the AngularJS route's parameters and
 * query (`$location.search()`).
 * @param {string} reactRoute a path below /teacher/, starting with "/"
 * @param {Record<string, string>} [pathParams]
 * @param {Record<string, string | boolean | Array<string>>} [search]
 * @returns {string}
 */
export function buildReactUrl(reactRoute, pathParams = {}, search = {}) {
    if (typeof reactRoute !== "string" || !reactRoute.startsWith("/")) {
        throw new TypeError(`A React route starts with "/": ${String(reactRoute)}`);
    }

    const path = reactRoute.replace(ROUTE_PARAMETER, (match, name) => {
        const value = pathParams[name];
        return value === undefined || value === null ? "" : encodeURIComponent(value);
    });

    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(search ?? {})) {
        for (const item of Array.isArray(value) ? value : [value]) {
            appendSearch(params, name, item);
        }
    }
    const query = params.toString();

    return `${TEACHER_APP_BASE_PATH}${path}${query ? `?${query}` : ""}`;
}

/**
 * The React Activities page, with its URL state: `/teacher/activities`,
 * `/teacher/activities?tab=finished`, `/teacher/activities?status=not-started`.
 * @param {{ tab?: string, status?: string, q?: string }} [query]
 * @returns {string}
 */
export function activitiesPageUrl(query = {}) {
    return buildReactUrl(ACTIVITIES_PAGE_ROUTE, {}, query);
}

/**
 * The React dashboard of an activity: `/teacher/activities/42`. The AngularJS
 * pages open it with a full navigation, not through the redirect.
 * @param {number | string} sessionId
 * @returns {string}
 */
export function activityDashboardUrl(sessionId) {
    return buildReactUrl(ACTIVITY_DASHBOARD_ROUTE, { id: sessionId });
}

/**
 * The React reports page of an activity: `/teacher/activities/42/reports`.
 * The AngularJS pages open it with a full navigation, not through the
 * redirect.
 * @param {number | string} sessionId
 * @returns {string}
 */
export function activityReportsUrl(sessionId) {
    return buildReactUrl(ACTIVITY_REPORTS_ROUTE, { id: sessionId });
}

/**
 * The React launch wizard: `/teacher/activities/new/42` for a design, or
 * `/teacher/activities/new` at its first step.
 * @param {number | string | null} [designId]
 * @returns {string}
 */
export function launchWizardUrl(designId = null) {
    return designId === null || designId === undefined
        ? buildReactUrl(LAUNCH_WIZARD_ROUTE)
        : buildReactUrl(LAUNCH_WIZARD_DESIGN_ROUTE, { designId });
}

/**
 * The React designs library, with its URL state: `/teacher/designs`,
 * `/teacher/designs?status=errors`, `/teacher/designs?tab=archived`.
 * @param {{ tab?: string, status?: string, q?: string }} [query]
 * @returns {string}
 */
export function designsLibraryUrl(query = {}) {
    return buildReactUrl(DESIGNS_LIBRARY_ROUTE, {}, query);
}

/**
 * The React create page, with a case to preselect:
 * `/teacher/designs/new?caseId=7`.
 * @param {{ caseId?: number | string }} [query]
 * @returns {string}
 */
export function newDesignUrl(query = {}) {
    return buildReactUrl(NEW_DESIGN_ROUTE, {}, query);
}

/**
 * The React viewer of a design: `/teacher/designs/42`.
 * @param {number | string} designId
 * @returns {string}
 */
export function designViewerUrl(designId) {
    return buildReactUrl(DESIGN_VIEWER_ROUTE, { id: designId });
}

/**
 * Registers each redirect as an ngRoute route whose `redirectTo` leaves the
 * AngularJS app: it calls `navigate` with the React URL and returns nothing,
 * so ngRoute keeps the empty route until the browser leaves the page.
 * @param {{ when: Function }} $routeProvider
 * @param {ReadonlyArray<{ angularRoute: string, reactRoute: string }>} redirects
 * @param {(url: string) => void} navigate a full navigation that replaces the
 *   history entry, such as `url => window.location.replace(url)`
 */
export function registerReactRouteRedirects($routeProvider, redirects, navigate) {
    for (const { angularRoute, reactRoute } of redirects) {
        // Fails when the app loads, not when a teacher follows the link.
        buildReactUrl(reactRoute);

        $routeProvider.when(angularRoute, {
            template: "",
            redirectTo(pathParams, path, search) {
                navigate(buildReactUrl(reactRoute, pathParams, search));
                return undefined;
            },
        });
    }
}
