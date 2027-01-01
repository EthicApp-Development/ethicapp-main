// The React teacher app under /teacher/ (#1507, epic #1501): the same session
// and role rules as /home, index.html for client routes, 404 for missing
// files, and the cache headers of a Vite build. An in-memory Express app
// serves a temporary build directory; a fake session middleware stands in for
// the Redis session.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import requireLegacyAuth from "../../middleware/requireLegacyAuth.js";
import teacherHome from "../teacher-home.js";
import {
    HASHED_ASSET_CACHE_CONTROL,
    INDEX_CACHE_CONTROL,
    UNHASHED_FILE_CACHE_CONTROL,
    cacheControlFor,
    createTeacherAppRouter,
    isFileRequest,
} from "../teacher-app.js";

const INDEX_HTML = "<!doctype html><html><body><div id=\"root\"></div>"
    + "<script type=\"module\" src=\"/teacher/assets/index-AbC123.js\"></script></body></html>";

const buildRoot = path.join(os.tmpdir(), `ethicapp-teacher-app-test-${crypto.randomUUID()}`);
const distDir = path.join(buildRoot, "dist");
const files = {
    "dist/index.html":              INDEX_HTML,
    "dist/assets/index-AbC123.js":  "console.log('teacher');",
    "dist/assets/index-AbC123.css": "body{}",
    "dist/robots.txt":              "User-agent: *",
    "dist/.env":                    "SECRET=1",
    // Outside the build: must never be reachable.
    "package.json":                 "{}",
};

const servers = [];
let baseUrl;
let unbuiltBaseUrl;

// The session the request claims, from test headers: no header, no session
// user, as for a request that NGINX did not hydrate.
function fakeSession(req, res, next) {
    const uid = req.get("X-Test-Uid");
    req.session = uid ? { uid: Number(uid), role: req.get("X-Test-Role") || null } : {};
    next();
}

async function startServer(router) {
    const app = express();
    app.use(fakeSession);
    app.use("/", requireLegacyAuth, teacherHome);
    app.use("/", requireLegacyAuth, router);
    app.use((req, res) => res.status(404).send("not found"));
    // eslint-disable-next-line no-unused-vars
    app.use((error, req, res, next) => res.status(500).send(error.message));

    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    servers.push(server);
    return `http://127.0.0.1:${server.address().port}`;
}

before(async () => {
    for (const [relativePath, content] of Object.entries(files)) {
        const filePath = path.join(buildRoot, relativePath);
        await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
        await fs.promises.writeFile(filePath, content);
    }

    baseUrl = await startServer(createTeacherAppRouter({ distDir }));
    unbuiltBaseUrl = await startServer(createTeacherAppRouter({
        distDir: path.join(buildRoot, "missing-dist"),
    }));
});

after(async () => {
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
    await fs.promises.rm(buildRoot, { recursive: true, force: true });
});

const TEACHER = { "X-Test-Uid": "7", "X-Test-Role": "P" };
const STUDENT = { "X-Test-Uid": "8", "X-Test-Role": "A" };
const ADMIN = { "X-Test-Uid": "9", "X-Test-Role": "S" };

async function get(urlPath, headers = TEACHER, { base = baseUrl, method = "GET" } = {}) {
    const response = await fetch(`${base}${urlPath}`, { headers, method, redirect: "manual" });
    const body = await response.text();
    return { status: response.status, headers: response.headers, body };
}

// Where a redirect from urlPath leads, resolved as a browser would.
function redirectTarget(urlPath, response) {
    return new URL(response.headers.get("location"), `${baseUrl}${urlPath}`).pathname;
}

describe("the teacher app route", () => {
    it("serves index.html at /teacher/ and at every client route, never stored", async () => {
        for (const urlPath of [
            "/teacher/",
            "/teacher/anything",
            "/teacher/activities/42/dashboard",
            "/teacher/designs/?tab=mine",
        ]) {
            const response = await get(urlPath);
            assert.equal(response.status, 200, urlPath);
            assert.equal(response.body, INDEX_HTML, urlPath);
            assert.match(response.headers.get("content-type"), /^text\/html/, urlPath);
            assert.equal(response.headers.get("cache-control"), INDEX_CACHE_CONTROL, urlPath);
        }
    });

    it("answers HEAD for a client route without a body", async () => {
        const response = await get("/teacher/anything", TEACHER, { method: "HEAD" });
        assert.equal(response.status, 200);
        assert.equal(response.body, "");
        assert.equal(response.headers.get("cache-control"), INDEX_CACHE_CONTROL);
    });

    it("adds the trailing slash to /teacher, keeping the query", async () => {
        const plain = await get("/teacher");
        assert.equal(plain.status, 302);
        assert.equal(plain.headers.get("location"), "/teacher/");

        const withQuery = await get("/teacher?from=home");
        assert.equal(withQuery.status, 302);
        assert.equal(withQuery.headers.get("location"), "/teacher/?from=home");
    });

    it("serves hashed assets with long-lived caching", async () => {
        const script = await get("/teacher/assets/index-AbC123.js");
        assert.equal(script.status, 200);
        assert.equal(script.body, "console.log('teacher');");
        assert.match(script.headers.get("content-type"), /javascript/);
        assert.equal(script.headers.get("cache-control"), HASHED_ASSET_CACHE_CONTROL);

        const style = await get("/teacher/assets/index-AbC123.css");
        assert.equal(style.status, 200);
        assert.equal(style.headers.get("cache-control"), HASHED_ASSET_CACHE_CONTROL);
    });

    it("revalidates build files without a hash and never stores index.html", async () => {
        const robots = await get("/teacher/robots.txt");
        assert.equal(robots.status, 200);
        assert.equal(robots.headers.get("cache-control"), UNHASHED_FILE_CACHE_CONTROL);

        const index = await get("/teacher/index.html");
        assert.equal(index.status, 200);
        assert.equal(index.headers.get("cache-control"), INDEX_CACHE_CONTROL);
    });

    it("answers 404, not index.html, for a missing file", async () => {
        for (const urlPath of [
            "/teacher/assets/index-Old999.js",
            "/teacher/assets/chunk",
            "/teacher/favicon.svg",
            "/teacher/.env",
            "/teacher/../package.json",
            "/teacher/%2e%2e/package.json",
        ]) {
            const response = await get(urlPath);
            assert.equal(response.status, 404, urlPath);
            assert.notEqual(response.body, INDEX_HTML, urlPath);
        }
    });

    it("leaves writes to the rest of the app", async () => {
        const response = await get("/teacher/anything", TEACHER, { method: "POST" });
        assert.equal(response.status, 404);
    });

    it("does not take paths that only start like /teacher", async () => {
        const response = await get("/teachers/");
        assert.equal(response.status, 404);
    });

    it("answers 404 for every path while the app is not built", async () => {
        for (const urlPath of ["/teacher/", "/teacher/anything", "/teacher/assets/index-AbC123.js"]) {
            const response = await get(urlPath, TEACHER, { base: unbuiltBaseUrl });
            assert.equal(response.status, 404, urlPath);
            assert.equal(response.headers.get("cache-control"), null, urlPath);
        }
    });
});

describe("the teacher app's session and role rules, as /home's", () => {
    it("sends a request without a session to sign-in, as /home does", async () => {
        const home = await get("/home", {});
        assert.equal(home.status, 302);
        for (const urlPath of ["/teacher", "/teacher/", "/teacher/anything", "/teacher/assets/index-AbC123.js"]) {
            const response = await get(urlPath, {});
            assert.equal(response.status, 302, urlPath);
            assert.equal(response.headers.get("location"), "/auth/login", urlPath);
            assert.equal(redirectTarget(urlPath, response), redirectTarget("/home", home), urlPath);
        }
    });

    it("redirects every role other than P where /home redirects it", async () => {
        for (const headers of [STUDENT, ADMIN, { "X-Test-Uid": "10" }]) {
            const home = await get("/home", headers);
            assert.equal(home.status, 302);
            for (const urlPath of [
                "/teacher",
                "/teacher/",
                "/teacher/activities/42",
                "/teacher/assets/index-AbC123.js",
                "/teacher/index.html",
            ]) {
                const response = await get(urlPath, headers);
                assert.equal(response.status, 302, urlPath);
                assert.notEqual(response.body, INDEX_HTML, urlPath);
                assert.equal(redirectTarget(urlPath, response), redirectTarget("/home", home),
                    `${urlPath} as ${headers["X-Test-Role"] ?? "no role"}`);
                assert.equal(redirectTarget(urlPath, response), "/", urlPath);
            }
        }
    });
});

describe("the teacher app's path helpers", () => {
    it("chooses the cache policy by build path", () => {
        assert.equal(cacheControlFor("index.html"), INDEX_CACHE_CONTROL);
        assert.equal(cacheControlFor(path.join("assets", "index-AbC123.js")), HASHED_ASSET_CACHE_CONTROL);
        assert.equal(cacheControlFor("assets/fonts/x-1a2b.woff2"), HASHED_ASSET_CACHE_CONTROL);
        assert.equal(cacheControlFor("robots.txt"), UNHASHED_FILE_CACHE_CONTROL);
        assert.equal(cacheControlFor("nested/index.html"), UNHASHED_FILE_CACHE_CONTROL);
    });

    it("tells files from client routes", () => {
        assert.equal(isFileRequest("/assets/index-AbC123.js"), true);
        assert.equal(isFileRequest("/assets/chunk"), true);
        assert.equal(isFileRequest("/favicon.svg"), true);
        assert.equal(isFileRequest("/.env"), true);
        assert.equal(isFileRequest("/"), false);
        assert.equal(isFileRequest("/activities/42/dashboard"), false);
        assert.equal(isFileRequest("/designs/"), false);
    });
});
