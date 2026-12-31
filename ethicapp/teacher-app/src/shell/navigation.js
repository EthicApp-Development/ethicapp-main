// The teacher shell's navigation map (#1511, epic #1501): one entry per
// section, pointing at the section's home.
//
// - `reactRoute`: its React route below /teacher/, which the shell links
//   through the router.
// - `angularRoute`: the same section's hash route in the AngularJS app at
//   /home, which redirects to the React route (REACT_ROUTE_REDIRECTS in
//   ethicapp/frontend/assets/js/helpers/react-route-redirects.js). The shell
//   follows it only for an entry without a React route, and every entry has
//   one; both go with the /home app (epic #1506).
// - `reactPages`: React routes inside a section whose own page is not React,
//   on which the sidebar marks the section. No section needs it.
//
// The sections: the home, the index route `/`, where sign-in lands (#1584);
// the launch wizard below `/activities/new` (#1581); Activities at
// `/activities`, with an activity's dashboard (#1535) and reports page
// (#1580) below it (#1579); the designs area below `/designs` (#1561); and
// the cases area below `/cases` (epic #1504). Labels are keys of the teacher
// catalogs; icons are the Font Awesome classes of the AngularJS shell's
// sidebar (ethicapp/backend/views/home.ejs), which shows the same sections.

import { matchPath } from 'react-router';

export const ANGULAR_APP_PATH = '/home';
// Where the browser router serves this app (vite.config.js `base`).
export const TEACHER_APP_PATH = '/teacher';
export const LOGOUT_PATH = '/logout';
export const ETHICAPP_LOGO_SRC = '/images/logos/ethicapp-logo.svg';
// The endpoint of the AngularJS shell's "back to management console" form,
// which ends the impersonation and lands on /mng/users
// (backend/controllers/users/impersonation.js).
export const IMPERSONATION_STOP_PATH = '/api/admin/impersonation/stop';
// The institution's logo; 404 on an installation without one, and the
// sidebar then hides its slot.
export const INSTITUTION_LOGO_SRC = '/institution/logo';

/** The full URL of an AngularJS hash route: `/home#!/cases`. */
export function angularHref(angularRoute) {
  return `${ANGULAR_APP_PATH}#!${angularRoute}`;
}

/**
 * The full URL of a React route, for a plain link that leaves the router
 * (a new tab): `/teacher/designs/7/edit`.
 */
export function reactHref(reactRoute) {
  return `${TEACHER_APP_PATH}${reactRoute}`;
}

/** The sidebar's sections, in the AngularJS sidebar's order. */
export const TEACHER_SECTIONS = Object.freeze([
  {
    id: 'home',
    labelKey: 'nav_pill_title_home',
    iconClass: 'fa fa-home',
    angularRoute: '/',
    reactRoute: '/'
  },
  {
    id: 'launch-activity',
    labelKey: 'nav_pill_title_launch_activity',
    iconClass: 'fa-brands fa-space-awesome',
    angularRoute: '/activities/new',
    reactRoute: '/activities/new'
  },
  {
    id: 'activities',
    labelKey: 'nav_pill_title_activities',
    iconClass: 'fa-solid fa-drum',
    angularRoute: '/activities',
    reactRoute: '/activities'
  },
  {
    id: 'designs',
    labelKey: 'nav_pill_title_designs',
    iconClass: 'fa fa-paint-brush',
    angularRoute: '/designs',
    reactRoute: '/designs'
  },
  {
    id: 'cases',
    labelKey: 'nav_pill_title_cases',
    iconClass: 'fa fa-book',
    angularRoute: '/cases',
    reactRoute: '/cases'
  }
].map((section) => Object.freeze(section)));

/** The top bar's profile link, to the React profile page since #1583. */
export const PROFILE_ENTRY = Object.freeze({
  id: 'profile',
  labelKey: 'profile',
  angularRoute: '/profile',
  reactRoute: '/profile'
});

/**
 * Where an entry leads: `{ kind: 'react', to }` for a router link below
 * /teacher/, or `{ kind: 'angular', href }` for a full navigation.
 */
export function entryTarget(entry) {
  if (entry.reactRoute) {
    return { kind: 'react', to: entry.reactRoute };
  }
  return { kind: 'angular', href: angularHref(entry.angularRoute) };
}

function routeHolds(route, pathname) {
  if (route === '/') {
    return pathname === '/';
  }
  return pathname === route || pathname.startsWith(`${route}/`);
}

/**
 * The id of the section whose React route holds `pathname` (a router path,
 * below /teacher/), as the AngularJS sidebar marks its active entry: the
 * longest route wins, so `/activities/new` is not also `/activities`. When
 * no React route holds it, the section with a React page at `pathname`
 * (`reactPages`). Null when no section holds the path.
 */
export function activeSectionId(sections, pathname) {
  const holders = sections.filter((section) => section.reactRoute && routeHolds(section.reactRoute, pathname));
  holders.sort((first, second) => second.reactRoute.length - first.reactRoute.length);
  if (holders.length > 0) {
    return holders[0].id;
  }
  const withPage = sections.find((section) => (
    section.reactPages?.some((page) => matchPath({ path: page, end: true }, pathname))
  ));
  return withPage?.id ?? null;
}
