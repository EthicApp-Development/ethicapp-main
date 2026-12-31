// GET /home (#1622, epic #1506): a teacher is redirected to the React teacher
// app at /teacher/, with no fragment in the Location so that the browser keeps
// an old link's `#!<route>`; other roles go where they went before, and a
// request without a session goes to sign-in. An in-memory Express app with a
// fake session middleware in place of the Redis session.
import assert from "node:assert/strict";
import express from "express";
import { after, before, describe, it } from "node:test";

import requireLegacyAuth from "../../middleware/requireLegacyAuth.js";
import teacherHome, { TEACHER_APP_HOME_URL } from "../teacher-home.js";

let server;
let baseUrl;

function fakeSession(req, res, next) {
    const uid = req.get("X-Test-Uid");
    req.session = uid ? { uid: Number(uid), role: req.get("X-Test-Role") || null } : {};
    next();
}

before(async () => {
    const app = express();
    app.use(fakeSession);
    app.use("/", requireLegacyAuth, teacherHome);
    app.use((req, res) => res.status(404).send("not found"));
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise((resolve) => server.close(resolve));
});

const TEACHER = { "X-Test-Uid": "7", "X-Test-Role": "P" };
const STUDENT = { "X-Test-Uid": "8", "X-Test-Role": "A" };
const ADMIN = { "X-Test-Uid": "9", "X-Test-Role": "S" };
const NO_ROLE = { "X-Test-Uid": "10" };

async function request(urlPath, headers, method = "GET") {
    const response = await fetch(`${baseUrl}${urlPath}`, { headers, method, redirect: "manual" });
    const body = await response.text();
    return { status: response.status, location: response.headers.get("location"), body };
}

// Where a redirect from urlPath leads, resolved as a browser resolves it,
// fragment included: a Location without one keeps the request's.
function browserTarget(requestUrl, location) {
    const target = new URL(location, requestUrl);
    if (target.hash === "") {
        target.hash = new URL(requestUrl).hash;
    }
    return `${target.pathname}${target.search}${target.hash}`;
}

describe("GET /home", () => {
    it("redirects a teacher to the React teacher app, with no page of its own", async () => {
        assert.equal(TEACHER_APP_HOME_URL, "/teacher/");
        for (const method of ["GET", "HEAD"]) {
            const response = await request("/home", TEACHER, method);
            assert.equal(response.status, 302, method);
            assert.equal(response.location, "/teacher/", method);
            assert.doesNotMatch(response.body, /ng-app|TeacherApp|teacher-admin/, method);
        }
    });

    it("leaves the fragment to the browser, which carries an old #! link to /teacher/", async () => {
        const response = await request("/home", TEACHER);
        assert.doesNotMatch(response.location, /#/);
        assert.equal(browserTarget("https://ethicapp.test/home#!/cases/7?tab=archived", response.location),
            "/teacher/#!/cases/7?tab=archived");
        assert.equal(browserTarget("https://ethicapp.test/home", response.location), "/teacher/");
    });

    it("drops the query of /home itself, which the AngularJS app never read", async () => {
        const response = await request("/home?from=mail", TEACHER);
        assert.equal(response.status, 302);
        assert.equal(response.location, "/teacher/");
    });

    it("sends every other role to the site root, as before", async () => {
        for (const headers of [STUDENT, ADMIN, NO_ROLE]) {
            const response = await request("/home", headers);
            const role = headers["X-Test-Role"] ?? "no role";
            assert.equal(response.status, 302, role);
            assert.equal(response.location, ".", role);
            assert.equal(new URL(response.location, `${baseUrl}/home`).pathname, "/", role);
        }
    });

    it("sends a request without a session to sign-in", async () => {
        const response = await request("/home", {});
        assert.equal(response.status, 302);
        assert.equal(response.location, "/auth/login");
    });

    it("leaves other paths and methods to the rest of the app", async () => {
        assert.equal((await request("/home", TEACHER, "POST")).status, 404);
        assert.equal((await request("/home/anything", TEACHER)).status, 404);
    });
});
