// The teacher app's URLs, shared by the page helpers: the React routes below
// /teacher/ and the old AngularJS hash routes below /home#!, and the route a
// URL or a link names, read the same way from either. Every page helper
// builds its React URL with `reactUrl`; `angularUrl` builds an old /home#!
// link, which `GET /home` redirects to /teacher/ with its fragment, where the
// React app replaces it with the React route it names (#1622).
import { expect } from "@playwright/test";
import { escapeRegExp } from "./dashboard.js";

// The React teacher app's routes, below /teacher/.
export const APP_PATH = "/teacher";

// The old AngularJS teacher app's routes, in the hash of /home.
export const ANGULAR_PATH = "/home#!";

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

/** The URL of an AngularJS route, "/activities" → "/home#!/activities". */
export function angularUrl(route, query = {}) {
    return withQuery(`${ANGULAR_PATH}${route}`, query);
}

/** The URL of a React route, "/designs" → "/teacher/designs". */
export function reactUrl(route, query = {}) {
    return withQuery(`${APP_PATH}${route}`, query);
}

/**
 * The route of a URL or of a link's `href`: its path below /teacher/ and its
 * query. An AngularJS route keeps them in the hash, after "#!". The React
 * index (/teacher/) and the AngularJS home (/home#!/) are both "/".
 * @returns {{ path: string, params: URLSearchParams }}
 */
export function routeOf(href) {
    const url = new URL(href, "http://teacher.invalid/home");
    if (url.hash.startsWith("#!")) {
        const [path, search = ""] = url.hash.slice(2).split("?");
        return { path, params: new URLSearchParams(search) };
    }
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
 * Waits for the browser to be on the route `path` (below /teacher/ or after
 * "#!"), with `query` when given: `{ key: value }`, null for an absent key.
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
