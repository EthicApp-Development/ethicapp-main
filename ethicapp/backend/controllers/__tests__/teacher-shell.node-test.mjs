// The teacher shell's server side (#1511, epic #1501): GET /users/session,
// which gives the React shell its session flags. An in-memory Express app
// with a fake session stands in for the Redis session.
import assert from "node:assert/strict";
import express from "express";
import { after, before, describe, it } from "node:test";

import { isAdministratorImpersonation } from "../../helpers/auth-helper.js";
import requireLegacyAuth from "../../middleware/requireLegacyAuth.js";
import teacherSession from "../users/teacher-session.js";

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
