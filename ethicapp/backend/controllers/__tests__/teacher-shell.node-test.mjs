// The teacher shell's server side (#1511, epic #1501): GET /users/session,
// which gives the React shell the session flags that home.ejs reads from
// res.locals, and the AngularJS shell's links to the React pages. An
// in-memory Express app with a fake session stands in for the Redis session.
import assert from "node:assert/strict";
import ejs from "ejs";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

import { isAdministratorImpersonation } from "../../helpers/auth-helper.js";
import requireLegacyAuth from "../../middleware/requireLegacyAuth.js";
import teacherSession from "../users/teacher-session.js";

const homeView = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../views/home.ejs");

let server;
let baseUrl;
let nextSession = null;

before(async () => {
    const app = express();
    app.use((req, res, next) => {
        req.session = nextSession ?? {};
        next();
    });
    app.use("/", requireLegacyAuth, teacherSession);
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise((resolve) => server.close(resolve));
});

async function getSession(session) {
    nextSession = session;
    const response = await fetch(`${baseUrl}/users/session`, { redirect: "manual" });
    const text = await response.text();
    return {
        status:  response.status,
        headers: response.headers,
        body:    response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text,
    };
}

describe("isAdministratorImpersonation", () => {
    it("is true only while an administrator impersonates", () => {
        assert.equal(isAdministratorImpersonation({ impersonating: true, authRole: "S" }), true);
        assert.equal(isAdministratorImpersonation({ impersonating: true, authRole: "P" }), false);
        assert.equal(isAdministratorImpersonation({ impersonating: false, authRole: "S" }), false);
        assert.equal(isAdministratorImpersonation({ role: "P" }), false);
        assert.equal(isAdministratorImpersonation(undefined), false);
    });
});

describe("GET /users/session", () => {
    it("tells a teacher's own session from an administrator's impersonation", async () => {
        const own = await getSession({ uid: 7, role: "P" });
        assert.equal(own.status, 200);
        assert.deepEqual(own.body, { success: true, data: { role: "P", impersonating: false } });
        assert.equal(own.headers.get("cache-control"), "no-store, private");

        const impersonated = await getSession({
            uid: 7, role: "P", impersonating: true, authUid: 1, authRole: "S",
        });
        assert.equal(impersonated.status, 200);
        assert.deepEqual(impersonated.body, { success: true, data: { role: "P", impersonating: true } });
    });

    it("sends a request without a session to sign-in, as every page does", async () => {
        const response = await getSession(null);
        assert.equal(response.status, 302);
        assert.equal(response.headers.get("location"), "/auth/login");
    });

    it("refuses other roles", async () => {
        for (const role of ["A", "S"]) {
            const response = await getSession({ uid: 8, role });
            assert.equal(response.status, 403, role);
        }
    });
});

describe("the AngularJS shell's links to the React pages", () => {
    const render = (locals) => ejs.renderFile(homeView, {
        administratorImpersonation: false,
        ...locals,
    });

    it("leads the brand and Home to the React home (#1584)", async () => {
        const html = await render();
        assert.match(html, /<a href="\/teacher\/" class="teacher-topbar-brand">/);
        assert.match(html, /<a href="\/teacher\/" ng-click="teacherSidebarOpen = false" title="\{\{ 'nav_pill_title_home' \| translate \}\}">/);
        assert.doesNotMatch(html, /href="#!\/"/);
        assert.doesNotMatch(html, /href="\/home"/);
    });

    it("leads Designs to the React designs library (#1561)", async () => {
        const html = await render();
        assert.match(html, /<a href="\/teacher\/designs" ng-click="teacherSidebarOpen = false" title="\{\{ 'nav_pill_title_designs' \| translate \}\}">/);
    });

    it("leads Launch Activity to the React launch wizard (#1581)", async () => {
        const html = await render();
        assert.match(html, /<a href="\/teacher\/activities\/new" ng-click="teacherSidebarOpen = false" title="\{\{ 'nav_pill_title_launch_activity' \| translate \}\}">/);
        assert.doesNotMatch(html, /href="#!\/activities\/new"/);
    });

    it("leads Activities to the React Activities page (#1579)", async () => {
        const html = await render();
        assert.match(html, /<a href="\/teacher\/activities" ng-click="teacherSidebarOpen = false" title="\{\{ 'nav_pill_title_activities' \| translate \}\}">/);
        assert.doesNotMatch(html, /isTeacherNavActive\('\/activities/);
    });

    it("leads Cases to the React case library, with no entry marked (#1609)", async () => {
        const html = await render();
        assert.match(html, /<a href="\/teacher\/cases" ng-click="teacherSidebarOpen = false" title="\{\{ 'nav_pill_title_cases' \| translate \}\}">/);
        assert.doesNotMatch(html, /isTeacherNavActive/);
    });

    it("has one entry for the React home, without the old preview entry (#1585)", async () => {
        const html = await render();
        const nav = html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
        assert.equal(nav.match(/href="\/teacher\/"/g).length, 1);
        assert.doesNotMatch(nav, /fa-flask/);
    });

    it("names the navigation and its toggle with translation keys", async () => {
        const html = await render();
        assert.match(html, /<nav aria-label="\{\{ 'teacher_shell_navigation' \| translate \}\}">/);
        assert.match(html, /aria-label="\{\{ 'teacher_shell_toggle_navigation' \| translate \}\}"/);
    });
});
