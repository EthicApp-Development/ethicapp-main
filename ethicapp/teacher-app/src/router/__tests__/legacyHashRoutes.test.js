// Old `/home#!<route>` links in the React app (#1622, epic #1506): the table
// of AngularJS hash routes that became React pages, the React route each
// fragment names, and its replacement before the router reads the URL. The
// table and its cases come from the AngularJS redirects
// (ethicapp/frontend/assets/js/helpers/react-route-redirects.js).
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LEGACY_HASH_ROUTES,
  parseLegacyHash,
  reactRouteForLegacyHash,
  replaceLegacyHashUrl
} from '../legacyHashRoutes.js';

const PORTED_ROUTES = ['/', '/activities', '/activities/new', '/activities/new/:designId', '/activities/:id',
  '/activities/:id/reports', '/designs', '/designs/new', '/designs/:id', '/designs/:id/edit', '/profile', '/cases',
  '/cases/new', '/cases/:id/edit', '/cases/:id'];

describe('LEGACY_HASH_ROUTES', () => {
  it('holds every AngularJS route ported to React, each to the React route of the same path', () => {
    expect(LEGACY_HASH_ROUTES).toEqual(PORTED_ROUTES.map((route) => ({ hashRoute: route, reactRoute: route })));
    expect(Object.isFrozen(LEGACY_HASH_ROUTES)).toBe(true);
    expect(LEGACY_HASH_ROUTES.every((entry) => Object.isFrozen(entry))).toBe(true);
  });
});

describe('parseLegacyHash', () => {
  it('splits a hash route into its path, query and anchor, as the URL has them', () => {
    expect(parseLegacyHash('#!/cases/7?tab=x&q=%C3%A9tica#notes'))
      .toEqual({ path: '/cases/7', search: '?tab=x&q=%C3%A9tica', anchor: '#notes' });
    expect(parseLegacyHash('#!/designs')).toEqual({ path: '/designs', search: '', anchor: '' });
  });

  it('reads the empty route and a route without its slash', () => {
    expect(parseLegacyHash('#!')).toEqual({ path: '/', search: '', anchor: '' });
    expect(parseLegacyHash('#!?from=mail')).toEqual({ path: '/', search: '?from=mail', anchor: '' });
    expect(parseLegacyHash('#!cases')).toEqual({ path: '/cases', search: '', anchor: '' });
    expect(parseLegacyHash('#!/cases?#')).toEqual({ path: '/cases', search: '', anchor: '' });
  });

  it('is null for any other fragment', () => {
    for (const hash of ['', '#', '#/cases', '#section', '!/cases', undefined, null]) {
      expect(parseLegacyHash(hash), String(hash)).toBeNull();
    }
  });
});

describe('reactRouteForLegacyHash', () => {
  it('sends the home to the React home, with its query', () => {
    expect(reactRouteForLegacyHash('#!')).toBe('/');
    expect(reactRouteForLegacyHash('#!/')).toBe('/');
    expect(reactRouteForLegacyHash('#!/?from=mail')).toBe('/?from=mail');
  });

  it('sends the Activities page, the launch wizard, the dashboard and the reports page, with their query', () => {
    expect(reactRouteForLegacyHash('#!/activities')).toBe('/activities');
    expect(reactRouteForLegacyHash('#!/activities?tab=finished')).toBe('/activities?tab=finished');
    expect(reactRouteForLegacyHash('#!/activities?status=not-started')).toBe('/activities?status=not-started');
    expect(reactRouteForLegacyHash('#!/activities/new?step=2')).toBe('/activities/new?step=2');
    expect(reactRouteForLegacyHash('#!/activities/new/42?step=1')).toBe('/activities/new/42?step=1');
    expect(reactRouteForLegacyHash('#!/activities/42?tab=design')).toBe('/activities/42?tab=design');
    expect(reactRouteForLegacyHash('#!/activities/12/reports')).toBe('/activities/12/reports');
  });

  it('sends the designs area, with its query', () => {
    expect(reactRouteForLegacyHash('#!/designs?tab=archived&q=%C3%A9tica')).toBe('/designs?tab=archived&q=%C3%A9tica');
    expect(reactRouteForLegacyHash('#!/designs/new?caseId=7')).toBe('/designs/new?caseId=7');
    expect(reactRouteForLegacyHash('#!/designs/42')).toBe('/designs/42');
    expect(reactRouteForLegacyHash('#!/designs/42/edit')).toBe('/designs/42/edit');
  });

  it('sends the cases pages, with their query, the new case page before a case', () => {
    expect(reactRouteForLegacyHash('#!/cases?tab=archived')).toBe('/cases?tab=archived');
    expect(reactRouteForLegacyHash('#!/cases?status=in-use&q=%C3%A9tica')).toBe('/cases?status=in-use&q=%C3%A9tica');
    expect(reactRouteForLegacyHash('#!/cases/new')).toBe('/cases/new');
    expect(reactRouteForLegacyHash('#!/cases/42')).toBe('/cases/42');
    expect(reactRouteForLegacyHash('#!/cases/42/edit?from=mail')).toBe('/cases/42/edit?from=mail');
  });

  it('sends the profile page', () => {
    expect(reactRouteForLegacyHash('#!/profile')).toBe('/profile');
  });

  it('keeps the parameters as the URL encodes them, and the anchor', () => {
    expect(reactRouteForLegacyHash('#!/cases/a%20b%2Fc')).toBe('/cases/a%20b%2Fc');
    expect(reactRouteForLegacyHash('#!/cases/7?tab=x#notes')).toBe('/cases/7?tab=x#notes');
  });

  it('ignores one trailing slash, as ngRoute did', () => {
    expect(reactRouteForLegacyHash('#!/cases/?tab=archived')).toBe('/cases?tab=archived');
    expect(reactRouteForLegacyHash('#!/designs/42/')).toBe('/designs/42');
  });

  it('fills the React route of a table entry with the parameters', () => {
    const routes = [{ hashRoute: '/activities/:session_id/reports', reactRoute: '/reports/:session_id' }];
    expect(reactRouteForLegacyHash('#!/activities/12/reports?x=1', routes)).toBe('/reports/12?x=1');
  });

  it('sends the AngularJS error pages to the home, without their query', () => {
    expect(reactRouteForLegacyHash('#!/error/404')).toBe('/');
    expect(reactRouteForLegacyHash('#!/error/500/2')).toBe('/');
    expect(reactRouteForLegacyHash('#!/error/403?x=1')).toBe('/');
    expect(reactRouteForLegacyHash('#!/error')).toBe('/');
    expect(reactRouteForLegacyHash('#!/errors')).toBe('/errors');
  });

  it('keeps the path of any other route, for the router to handle', () => {
    expect(reactRouteForLegacyHash('#!/no/such/page?x=1')).toBe('/no/such/page?x=1');
    expect(reactRouteForLegacyHash('#!/cases/42/analyses')).toBe('/cases/42/analyses');
  });

  it('is null when the fragment is not a hash route', () => {
    expect(reactRouteForLegacyHash('')).toBeNull();
    expect(reactRouteForLegacyHash('#notes')).toBeNull();
  });
});

function fakeBrowser(href) {
  const url = new URL(href);
  const history = { replaceState: vi.fn() };
  return { location: { origin: url.origin, hash: url.hash }, history, basename: '/teacher' };
}

describe('replaceLegacyHashUrl', () => {
  it('replaces the history entry with the React URL', () => {
    const browser = fakeBrowser('https://ethicapp.test/teacher/#!/cases/7?tab=x');
    expect(replaceLegacyHashUrl(browser)).toBe('/teacher/cases/7?tab=x');
    expect(browser.history.replaceState).toHaveBeenCalledExactlyOnceWith(null, '', '/teacher/cases/7?tab=x');
  });

  it('sends the empty route and the home to /teacher/', () => {
    for (const href of ['https://ethicapp.test/teacher/#!', 'https://ethicapp.test/teacher/#!/']) {
      const browser = fakeBrowser(href);
      expect(replaceLegacyHashUrl(browser), href).toBe('/teacher/');
    }
  });

  it('reads the fragment on any path of the app', () => {
    const browser = fakeBrowser('https://ethicapp.test/teacher/designs#!/activities?tab=finished');
    expect(replaceLegacyHashUrl(browser)).toBe('/teacher/activities?tab=finished');
  });

  it('opens the home for a route that would leave the app', () => {
    for (const hash of ['#!/../home', '#!/%2e%2e/auth/login', '#!/..']) {
      const browser = fakeBrowser(`https://ethicapp.test/teacher/${hash}`);
      expect(replaceLegacyHashUrl(browser), hash).toBe('/teacher/');
    }
    const browser = fakeBrowser('https://ethicapp.test/teacher/#!//evil.test/x');
    expect(replaceLegacyHashUrl(browser)).toBe('/teacher//evil.test/x');
  });

  it('leaves any other URL as it is', () => {
    for (const href of ['https://ethicapp.test/teacher/cases', 'https://ethicapp.test/teacher/cases#notes']) {
      const browser = fakeBrowser(href);
      expect(replaceLegacyHashUrl(browser), href).toBeNull();
      expect(browser.history.replaceState).not.toHaveBeenCalled();
    }
  });
});

// The router's basename, as src/router/index.jsx reads it: `/teacher` in the
// app, empty under Vitest, which serves the tests from `/`.
const BASENAME = import.meta.env.BASE_URL.replace(/\/$/, '');

describe('the router at start', () => {
  let router;

  afterEach(() => {
    router?.dispose();
    router = undefined;
    window.history.replaceState(null, '', '/');
  });

  async function startAt(route) {
    window.history.replaceState(null, '', `${BASENAME}${route}`);
    const length = window.history.length;
    vi.resetModules();
    ({ default: router } = await import('../index.jsx'));
    expect(window.history.length).toBe(length);
    return router;
  }

  it('starts on the React route of an old link, with no #! in the address bar and no new history entry', async () => {
    const started = await startAt('/#!/cases?tab=archived');
    expect(started.state.location.pathname).toBe('/cases');
    expect(started.state.location.search).toBe('?tab=archived');
    expect(window.location.pathname).toBe(`${BASENAME}/cases`);
    expect(window.location.search).toBe('?tab=archived');
    expect(window.location.hash).toBe('');
  });

  it('starts on a case of an old link', async () => {
    const started = await startAt('/#!/cases/7');
    expect(started.state.location.pathname).toBe('/cases/7');
    expect(started.state.matches.at(-1).route.path).toBe(':id');
  });

  it('starts on the home for an old error page', async () => {
    const started = await startAt('/#!/error/404');
    expect(started.state.location.pathname).toBe('/');
    expect(window.location.href).toBe(`${window.location.origin}${BASENAME}/`);
  });

  it('starts where it is for a URL without a hash route', async () => {
    const started = await startAt('/designs?tab=archived');
    expect(started.state.location.pathname).toBe('/designs');
    expect(started.state.location.search).toBe('?tab=archived');
  });
});
