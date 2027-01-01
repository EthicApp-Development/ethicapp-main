// The backend's error page (#1623, epic #1506): a page of its own, drawn on the
// server with no script and no stylesheet framework, in the language of the
// signed-in user's stored `preferred_locale`, else of Accept-Language. The
// backend's node tests
// (ethicapp/backend/middleware/__tests__/error-page.node-test.mjs) cover the
// 401, 403 and 500 answers; here the page is reached through NGINX.
import { test, expect } from "../support/fixtures.js";
import { BASE_URL } from "../support/environment.js";
import { saveProfileThroughApi } from "../support/profile.js";

// No route of the backend answers it, and NGINX sends it to the backend.
const MISSING_URL = "/e2e-no-such-backend-page";

// Assets the error page must not load: scripts and stylesheets under
// /assets, and anything named after the former teacher app's frameworks.
const SHELL_ASSET = /\/assets\/(js|css)\/|angular|bootstrap/i;

// URLs the backend served for the former teacher app until #1625 deleted
// it: its bundle, stylesheets, catalogs, Font Awesome copy, avatar and route
// templates. NGINX sends them to the backend, which no longer mounts them.
const REMOVED_SHELL_URLS = [
    "/assets/js/dist/teacher-admin.js",
    "/assets/js/dist/common-ethicapp-deps.js",
    "/assets/css/dist/assets-bundle.css",
    "/assets/css/bootstrap.min.css",
    "/assets/locales/en_US.json",
    "/assets/fontawesome/css/all.min.css",
    "/assets/images/user-placeholder/avatar-placeholder-64.svg",
    "/static/views/teacher/error.404.html",
];

const HTML_LANGUAGES = { es_CL: "es-CL", en_US: "en-US" };
const otherLocale = locale => (locale === "es_CL" ? "en_US" : "es_CL");

async function json(response, label) {
    expect(response.ok(), `${label} answered ${response.status()}`).toBe(true);
    return response.json();
}

test.describe("backend error page with a teacher session", () => {
    test("a missing backend URL shows the page in the teacher's language, with no script", async ({
        page, t, appLocale, teacherApi, consoleErrors,
    }) => {
        const { data: original } = await json(await teacherApi.get("/users/profile"),
            "GET /users/profile");
        // The page reads the stored language on the server: the project's.
        await saveProfileThroughApi(teacherApi, { ...original, preferred_locale: appLocale });
        try {
            const requests = [];
            page.on("request", request => requests.push(request));

            const response = await page.goto(MISSING_URL);

            expect(response.status()).toBe(404);
            await expect(page.locator("html")).toHaveAttribute("lang", HTML_LANGUAGES[appLocale]);
            await expect(page.getByRole("heading", { level: 1, name: t("404_not_found") }))
                .toBeVisible();
            await expect(page.getByRole("img", { name: "EthicApp" })).toBeVisible();
            await expect(page.getByRole("link", { name: t("login"), exact: true }))
                .toHaveAttribute("href", "/auth/login");
            await expect(page.getByRole("link", { name: t("register"), exact: true }))
                .toHaveAttribute("href", "/auth/register");

            await page.waitForLoadState("load");
            expect(requests.filter(request => request.resourceType() === "script")
                .map(request => request.url())).toEqual([]);
            expect(requests.map(request => request.url())
                .filter(url => SHELL_ASSET.test(url))).toEqual([]);
            // Chrome logs the page's own 404 as a failed load; nothing else.
            expect(consoleErrors.filter(error => !(
                error.startsWith("console: Failed to load resource")
                && error.includes(`(${BASE_URL}${MISSING_URL})`)
            ))).toEqual([]);

            // The stored language wins over the browser's.
            const html = await (await teacherApi.get(MISSING_URL, {
                headers: { Accept: "text/html", "Accept-Language": otherLocale(appLocale) },
            })).text();
            expect(html).toContain(`<html lang="${HTML_LANGUAGES[appLocale]}">`);
        } finally {
            // The seeded teacher's language, for the other tests.
            await saveProfileThroughApi(teacherApi, original);
        }
    });
});

test.describe("the former teacher app's files", () => {
    test("are gone: their URLs end on the error page", async ({ teacherApi }) => {
        for (const url of REMOVED_SHELL_URLS) {
            const response = await teacherApi.get(url, { headers: { Accept: "text/html" } });
            expect(response.status(), url).toBe(404);
            expect(response.headers()["content-type"], url).toMatch(/^text\/html/);
            // The 404 message, in the seeded teacher's stored language.
            expect(await response.text(), url).toMatch(/<h1>404 - /);
        }
    });
});

test.describe("backend error page without a session", () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test("a missing backend URL sends a visitor to sign-in before the backend answers", async ({
        page,
    }) => {
        await page.goto(MISSING_URL);

        await expect(page).toHaveURL(/\/auth\/login$/);
    });

    test("the page follows Accept-Language where the backend answers without a session", async ({
        playwright, t, appLocale,
    }) => {
        // The service callback route is the only backend route NGINX passes
        // without a session check, and a body that is not JSON fails before
        // the route runs: the backend answers it with its error page, in HTML.
        const visitor = await playwright.request.newContext({
            baseURL:          BASE_URL,
            storageState:     { cookies: [], origins: [] },
            extraHTTPHeaders: { "Accept-Language": HTML_LANGUAGES[appLocale] },
        });
        try {
            const response = await visitor.post("/external-services/callbacks", {
                headers: { "Content-Type": "application/json" },
                data:    "{not json",
            });

            expect(response.status()).toBe(400);
            expect(response.headers()["content-type"]).toMatch(/^text\/html/);
            expect(response.headers()["content-language"]).toBe(HTML_LANGUAGES[appLocale]);
            const html = await response.text();
            expect(html).toContain(`<html lang="${HTML_LANGUAGES[appLocale]}">`);
            expect(html).toContain(t("400_bad_request"));
            expect(html).not.toMatch(/<script|ng-app|bootstrap/i);
        } finally {
            await visitor.dispose();
        }
    });
});
