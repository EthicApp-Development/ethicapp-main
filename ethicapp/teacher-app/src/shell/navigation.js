// The teacher shell's navigation map (#1511, epic #1501): one entry per
// section, pointing at the section's current home.
//
// - `angularRoute`: its AngularJS hash route, reached by a full navigation to
//   `/home#!<route>`, while the section is not ported.
// - `reactRoute`: its React route below /teacher/, once it is; the shell then
//   links it through the router, and the AngularJS route redirects to it
//   (REACT_ROUTE_REDIRECTS in
//   ethicapp/frontend/assets/js/helpers/react-route-redirects.js).
// - `reactPages`: React routes of pages inside a section whose own page is
//   still in AngularJS, on which the sidebar marks the section, as the
//   AngularJS sidebar does. No section needs it since Activities was ported.
//
// Designs is ported (epic #1505, #1561): its library, create page, viewer
// and editor are React routes below `/designs`. Activities is ported
// (#1579): its page is `/activities`, and the activity dashboard,
// `/activities/:id` (#1535), and its reports page (#1580) are below it. So
// is the launch wizard (#1581), below `/activities/new`, a section of its
// own. The home is the index route, `/` (#1584), where sign-in lands. The
// case library is `/cases` (#1604, epic #1504); a case's view and the case
// forms below it are still in AngularJS. Labels are keys of the teacher
// catalogs;
// icons are the AngularJS sidebar's Font Awesome classes
// (ethicapp/backend/views/home.ejs).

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
