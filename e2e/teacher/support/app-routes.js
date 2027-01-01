// The teacher app's URLs, shared by the page helpers: the React routes below
// /teacher/, the route a URL or a link names, and the old AngularJS hash
// routes below /home#!. Every page helper builds its React URL with
// `reactUrl`; `legacyHomeUrl` builds an old /home#! bookmark, which `GET /home`
// redirects to /teacher/ with its fragment, where the React app replaces it
// with the React route it names (#1622).
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";

// The React teacher app's routes, below /teacher/.
export const APP_PATH = "/teacher";

// The old AngularJS teacher app's routes, in the hash of /home, which old
// bookmarks still name.
export const LEGACY_HOME_PATH = "/home#!";

/** `path` with `query` as its search, leaving out empty values. */
export function withQuery(path, query = {}) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== "") {
            params.set(key, String(value));
        }
    }
    const search = params.toString();
    return search ? `${path}?${search}` : path;
}

/** An old bookmark of an AngularJS route, "/activities" → "/home#!/activities". */
export function legacyHomeUrl(route, query = {}) {
    return withQuery(`${LEGACY_HOME_PATH}${route}`, query);
}

/** The URL of a React route, "/designs" → "/teacher/designs". */
export function reactUrl(route, query = {}) {
    return withQuery(`${APP_PATH}${route}`, query);
}

/**
 * The route of a URL or of a link's `href`: its path below /teacher/ and its
 * query. The index, /teacher/, is "/".
 * @returns {{ path: string, params: URLSearchParams }}
 */
export function routeOf(href) {
    const url = new URL(href, "http://teacher.invalid/");
    const path = url.pathname.replace(new RegExp(`^${APP_PATH}(?=/|$)`), "");
    return { path: path === "" ? "/" : path, params: url.searchParams };
}

/** The route the browser is on (`routeOf`). */
export function currentRoute(page) {
    return routeOf(page.url());
}

/** A name or text that starts with `text`. */
export function startsWith(text) {
    return new RegExp(`^${escapeRegExp(text)}`);
}

/** The route's query as an object of the given keys, null when absent. */
export function queryOf(params, keys) {
    return Object.fromEntries(keys.map(key => [key, params.get(key)]));
}

/**
 * Waits for the browser to be on the route `path` (below /teacher/), with
 * `query` when given: `{ key: value }`, null for an absent key.
 */
export async function expectRoute(page, path, query = null) {
    await expect.poll(() => currentRoute(page).path).toBe(path);
    if (query) {
        await expect.poll(() => queryOf(currentRoute(page).params, Object.keys(query)))
            .toEqual(query);
    }
}

/**
 * Loads `url` as a new document, also when the browser is already on its
 * path: going to a URL that differs only in its hash would not load the page
 * again, and would keep the page's state (and a request answered before the
 * test routed it).
 */
export async function openFresh(page, url) {
    if (new URL(page.url()).pathname === new URL(url, "http://teacher.invalid").pathname) {
        await page.goto("about:blank");
    }
    await page.goto(url);
}
