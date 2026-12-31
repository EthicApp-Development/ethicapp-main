// The backend's error page (#1623, epic #1506): the 404 and error handlers of
// middleware/error-page.js in an in-memory Express app with the real views,
// express-ejs-layouts and the real teacher catalogs. The user's stored
// preferred_locale comes from a fake reader instead of PostgreSQL.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import express from "express";
import expressLayouts from "express-ejs-layouts";

import {
    ERROR_MESSAGE_KEYS,
    ERROR_PAGE_LINK_KEYS,
    UNKNOWN_ERROR_MESSAGE_KEY,
    createErrorPageHandler,
    errorStatus,
    notFound,
} from "../error-page.js";
import { resolveRequestLocale } from "../../helpers/request-locale.js";
import { teacherCatalog, teacherTranslator } from "../../helpers/teacher-catalogs.js";

const backendDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LOCALES = ["es_CL", "en_US"];

// The stored preferred_locale of each user id the fake reader knows.
const storedLocales = new Map([[7, "es_CL"], [8, "en_US"], [9, null]]);

let server;
let baseUrl;
let nextSession = null;

before(async () => {
    const app = express();
    app.set("views", path.join(backendDirectory, "views"));
    app.set("view engine", "ejs");
    app.use(expressLayouts);
    // The AngularJS layout as the default, as app.js had it: the error page
    // must not be drawn inside it.
    app.set("layout", "./layouts/teacher-app");
    app.use(express.json());
    app.use((req, res, next) => {
        req.session = nextSession ?? {};
        next();
    });
    app.post("/json", (req, res) => res.json({ ok: true }));
    app.get("/forbidden", (req, res, next) => next(Object.assign(new Error("No"), { status: 403 })));
    app.get("/unauthorized", (req, res, next) => next(Object.assign(new Error("No"), { status: 401 })));
    app.get("/teapot", (req, res, next) => next(Object.assign(new Error("Tea"), { statusCode: 418 })));
    app.get("/throws", () => {
        throw new Error("database down");
    });
    app.get("/rejects", async () => {
        throw new Error("rejected");
    });
    app.get("/not-an-error", (req, res, next) => next("plain text"));
    app.use(notFound);
    app.use(createErrorPageHandler({
        resolveLocale: req => resolveRequestLocale(req, {
            loadPreferredLocale: async userId => storedLocales.get(userId) ?? null,
        }),
    }));

    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise(resolve => server.close(resolve));
});

async function get(pathname, { session = null, acceptLanguage, accept, method = "GET", body } = {}) {
    nextSession = session;
    const headers = {};
    if (acceptLanguage) {
        headers["Accept-Language"] = acceptLanguage;
    }
    if (accept) {
        headers.Accept = accept;
    }
    if (body !== undefined) {
        headers["Content-Type"] = "application/json";
    }
    const response = await fetch(`${baseUrl}${pathname}`, { method, headers, body });
    return { status: response.status, headers: response.headers, html: await response.text() };
}

function assertStandalonePage({ html, headers }) {
    assert.match(headers.get("content-type"), /^text\/html/u);
    assert.match(html, /^<!DOCTYPE html>/u);
    assert.doesNotMatch(html, /<script/iu, "no script");
    assert.doesNotMatch(html, /ng-app|ng-controller|ng-cloak|TeacherApp/u, "no AngularJS layout");
    assert.doesNotMatch(html, /\{\{/u, "no client-side expression");
    assert.doesNotMatch(html, /bootstrap|assets-bundle|\/assets\/|\/js\/dist\//iu,
        "no Bootstrap 3 or teacher bundle");
    assert.match(html, /<img src="\/images\/logos\/ethicapp-logo.svg" alt="EthicApp">/u);
}

function assertTranslatedPage(page, { status, locale }) {
    const t = teacherTranslator(locale);
    assert.equal(page.status, status);
    assertStandalonePage(page);
    const htmlLanguage = locale === "es_CL" ? "es-CL" : "en-US";
    assert.match(page.html, new RegExp(`<html lang="${htmlLanguage}">`, "u"));
    assert.equal(page.headers.get("content-language"), htmlLanguage);
    const messageKey = ERROR_MESSAGE_KEYS[status] ?? UNKNOWN_ERROR_MESSAGE_KEY;
    assert.ok(page.html.includes(`<h1>${escapeHtml(t(messageKey))}</h1>`),
        `the ${locale} text of ${messageKey}`);
    assert.ok(page.html.includes(`<a href="/auth/login">${escapeHtml(t("login"))}</a>`));
    assert.ok(page.html.includes(`<a href="/auth/register">${escapeHtml(t("register"))}</a>`));
}

function escapeHtml(text) {
    return text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;")
        .replace(/"/gu, "&#34;").replace(/'/gu, "&#39;");
}

describe("the error page's texts", () => {
    it("are in both catalogs, each in its own language", () => {
        const keys = [
            ...Object.values(ERROR_MESSAGE_KEYS),
            UNKNOWN_ERROR_MESSAGE_KEY,
            ...Object.values(ERROR_PAGE_LINK_KEYS),
        ];
        const [spanish, english] = LOCALES.map(locale => teacherCatalog(locale));
        for (const key of keys) {
            for (const [locale, catalog] of [["es_CL", spanish], ["en_US", english]]) {
                assert.equal(typeof catalog[key], "string", `${key} in ${locale}`);
                assert.ok(catalog[key].trim().length > 0, `${key} in ${locale}`);
            }
            assert.notEqual(spanish[key], english[key], `${key} differs between the catalogs`);
        }
        // The catalogs once held each other's error messages.
        assert.match(spanish["404_not_found"], /No es posible encontrar/u);
        assert.match(english["404_not_found"], /could not be found/u);
    });

    it("show the key itself when a catalog has none", () => {
        assert.equal(teacherTranslator("en_US")("no_such_key_1623"), "no_such_key_1623");
    });
});

describe("errorStatus", () => {
    it("keeps an error status and makes anything else a 500", () => {
        assert.equal(errorStatus({ status: 404 }), 404);
        assert.equal(errorStatus({ statusCode: 403 }), 403);
        assert.equal(errorStatus({ status: "400" }), 400);
        for (const error of [{}, { status: 200 }, { status: 302 }, { status: 600 }, { status: "x" },
            null, undefined, "text"]) {
            assert.equal(errorStatus(error), 500, JSON.stringify(error));
        }
    });
});

describe("a URL no route answers", () => {
    it("shows the 404 page in the signed-in user's stored language, whatever the browser's", async () => {
        assertTranslatedPage(
            await get("/no-such-page", { session: { uid: 7, role: "P" }, acceptLanguage: "en-US" }),
            { status: 404, locale: "es_CL" });
        assertTranslatedPage(
            await get("/no-such-page", { session: { uid: 8, role: "A" }, acceptLanguage: "es-CL" }),
            { status: 404, locale: "en_US" });
    });

    it("follows Accept-Language without a session or a stored language", async () => {
        assertTranslatedPage(await get("/no-such-page", { acceptLanguage: "es-AR,en;q=0.5" }),
            { status: 404, locale: "es_CL" });
        assertTranslatedPage(await get("/no-such-page", { acceptLanguage: "fr-FR,es;q=0.5" }),
            { status: 404, locale: "en_US" });
        assertTranslatedPage(await get("/no-such-page"), { status: 404, locale: "en_US" });
        assertTranslatedPage(
            await get("/no-such-page", { session: { uid: 9, role: "P" }, acceptLanguage: "es" }),
            { status: 404, locale: "es_CL" });
    });

    it("answers HTML even to a request that asks for JSON, as before", async () => {
        assertTranslatedPage(
            await get("/no-such-api", { accept: "application/json", acceptLanguage: "es-CL" }),
            { status: 404, locale: "es_CL" });
    });
});

describe("an error", () => {
    for (const locale of LOCALES) {
        const acceptLanguage = locale === "es_CL" ? "es-CL" : "en-US";

        it(`shows 401 and 403 with their messages (${locale})`, async () => {
            assertTranslatedPage(await get("/forbidden", { acceptLanguage }), { status: 403, locale });
            assertTranslatedPage(await get("/unauthorized", { acceptLanguage }), { status: 401, locale });
        });

        it(`shows 500 for a thrown or rejected error, and for a value that is not one (${locale})`,
            async () => {
                for (const pathname of ["/throws", "/rejects", "/not-an-error"]) {
                    const page = await get(pathname, { acceptLanguage });
                    assertTranslatedPage(page, { status: 500, locale });
                    assert.doesNotMatch(page.html, /database down|rejected|plain text/u,
                        "the error's own message stays out of the page");
                }
            });

        it(`shows 400 for a body that is not JSON (${locale})`, async () => {
            assertTranslatedPage(
                await get("/json", { method: "POST", body: "{not json", acceptLanguage }),
                { status: 400, locale });
        });

        it(`shows the unknown error message for another status (${locale})`, async () => {
            assertTranslatedPage(await get("/teapot", { acceptLanguage }), { status: 418, locale });
        });
    }

    it("is shown in English when the language cannot be resolved", async () => {
        const app = express();
        app.set("views", path.join(backendDirectory, "views"));
        app.set("view engine", "ejs");
        app.use(notFound);
        app.use(createErrorPageHandler({
            resolveLocale: async () => {
                throw new Error("no locale");
            },
        }));
        const failing = app.listen(0, "127.0.0.1");
        await new Promise(resolve => failing.once("listening", resolve));
        try {
            const response = await fetch(`http://127.0.0.1:${failing.address().port}/x`, {
                headers: { "Accept-Language": "es-CL" },
            });
            assertTranslatedPage(
                { status: response.status, headers: response.headers, html: await response.text() },
                { status: 404, locale: "en_US" });
        } finally {
            await new Promise(resolve => failing.close(resolve));
        }
    });
});

describe("app.js", () => {
    const source = readFileSync(path.join(backendDirectory, "app.js"), "utf8");

    it("sets no default layout and ends on the 404 and error handlers", () => {
        assert.match(source, /app\.set\("layout", false\);/u);
        assert.match(source, /app\.use\(notFound\);\s*app\.use\(errorPage\);\s*export default app;/u);
    });
});
