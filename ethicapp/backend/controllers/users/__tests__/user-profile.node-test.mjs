// The profile endpoints take a signed-in teacher's changes without a
// reCAPTCHA token (#1583, epic #1503, decision of 2026-12-30), also while
// RECAPTCHA_ENABLED is true: the session cookie is SameSite=Lax, so another
// site cannot send these POSTs with the session. PostgreSQL is a fake pg
// pool, so nothing here needs a database or reaches Google.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import userProfileRouter from "../user-profile.js";
import { installFakePgPool, requestRouter } from "../../__tests__/fake-pg-pool.mjs";

const TEACHER_SESSION = { uid: 7, role: "P" };

function rowsFor(sql, params) {
    if (/FROM languages/u.test(sql)) {
        return ["es_CL", "en_US"].includes(params?.[0]) ? [{ code: params[0] }] : [];
    }
    return [];
}

const db = installFakePgPool(rowsFor);
const savedRecaptchaEnabled = process.env.RECAPTCHA_ENABLED;

before(() => {
    process.env.RECAPTCHA_ENABLED = "true";
});

after(() => {
    db.restore();
    if (savedRecaptchaEnabled === undefined) {
        delete process.env.RECAPTCHA_ENABLED;
    } else {
        process.env.RECAPTCHA_ENABLED = savedRecaptchaEnabled;
    }
});

beforeEach(() => {
    db.reset();
});

describe("POST /users/profile without a reCAPTCHA token", () => {
    it("saves the name, gender and language while RECAPTCHA_ENABLED is true", async () => {
        const { status, body } = await requestRouter(userProfileRouter, {
            method:  "POST",
            path:    "/users/profile",
            session: TEACHER_SESSION,
            body:    { firstname: " Ada ", lastname: "Lovelace", sex: "f", preferred_locale: "es-CL" },
        });

        assert.equal(status, 200);
        assert.deepEqual(body, {
            success: true,
            message: "profile_updated",
            data:    { preferred_locale: "es_CL" },
        });
        const update = db.queries.find(({ sql }) => /UPDATE users/u.test(sql));
        assert.ok(update, "the profile is written");
        assert.deepEqual(update.params, ["Ada", "Lovelace", "F", "Ada Lovelace", "es_CL", 7]);
    });

    it("still refuses an invalid gender", async () => {
        const { status, body } = await requestRouter(userProfileRouter, {
            method:  "POST",
            path:    "/users/profile",
            session: TEACHER_SESSION,
            body:    { firstname: "Ada", lastname: "Lovelace", sex: "X" },
        });

        assert.equal(status, 400);
        assert.equal(body.error, "invalid_sex");
        assert.equal(db.queries.some(({ sql }) => /UPDATE users/u.test(sql)), false);
    });

    it("still refuses a student before anything is read or written", async () => {
        const { status } = await requestRouter(userProfileRouter, {
            method:  "POST",
            path:    "/users/profile",
            session: { uid: 31, role: "A" },
            body:    { firstname: "Ada", lastname: "Lovelace", sex: "F" },
        });

        assert.equal(status, 403);
        assert.deepEqual(db.queries, []);
    });
});

describe("POST /users/profile/avatar without a reCAPTCHA token", () => {
    it("asks for the picture, not for a token, while RECAPTCHA_ENABLED is true", async () => {
        const { status, body } = await requestRouter(userProfileRouter, {
            method:  "POST",
            path:    "/users/profile/avatar",
            session: TEACHER_SESSION,
            body:    {},
        });

        assert.equal(status, 400);
        assert.deepEqual(body, { success: false, error: "avatar_required" });
    });
});
