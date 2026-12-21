// GET /activities/:session_id/users/:user_id/responses/history (#1372): role P
// first, then the activity owner check, then the history read. The owner
// check and the read are fakes here; the integration suite
// (response-history.integration-test.mjs) runs them against PostgreSQL.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createResponseHistoryRouter } from "../response-history.js";
import { requestRouter } from "../../__tests__/fake-pg-pool.mjs";

const OWNER = Object.freeze({ uid: 5, role: "P" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });
const ITEMS = Object.freeze([{ itemInstanceId: 21, responses: [{ responseId: 300, iteration: 1 }] }]);

function setup({ owns = true, fail = false } = {}) {
    const calls = { owner: [], history: [] };
    const router = createResponseHistoryRouter({
        requireOwner: async (req, res, sessionId) => {
            calls.owner.push(sessionId);
            if (!owns) {
                res.status(404).json({ error: "Session not found." });
                return null;
            }
            return { sessionId: Number(sessionId) };
        },
        readHistory: async (sessionId, userId) => {
            calls.history.push([sessionId, userId]);
            if (fail) {
                throw new Error("database down");
            }
            return ITEMS;
        },
    });
    return { calls, router };
}

function history(router, session, path = "/activities/10/users/9/responses/history") {
    return requestRouter(router, { path, session });
}

describe("GET /activities/:session_id/users/:user_id/responses/history", () => {
    it("returns the participant's history to the activity's teacher", async () => {
        const { calls, router } = setup();

        const { status, body } = await history(router, OWNER);

        assert.equal(status, 200);
        assert.deepEqual(body, { sessionId: 10, userId: 9, items: ITEMS });
        assert.deepEqual(calls.owner, ["10"]);
        assert.deepEqual(calls.history, [[10, 9]]);
    });

    it("refuses a student with 403 before any check", async () => {
        const { calls, router } = setup();

        const { status } = await history(router, STUDENT);

        assert.equal(status, 403);
        assert.deepEqual(calls.owner, []);
        assert.deepEqual(calls.history, []);
    });

    it("answers another teacher's activity with the owner check's 404, reading nothing",
        async () => {
            const { calls, router } = setup({ owns: false });

            const { status, body } = await history(router, { uid: 6, role: "P" });

            assert.equal(status, 404);
            assert.deepEqual(body, { error: "Session not found." });
            assert.deepEqual(calls.history, []);
        });

    it("refuses a user id that is not an id with 400", async () => {
        const { calls, router } = setup();

        const { status } = await history(router, OWNER, "/activities/10/users/x/responses/history");

        assert.equal(status, 400);
        assert.deepEqual(calls.owner, []);
    });

    it("answers 500 when the read fails", async () => {
        const { router } = setup({ fail: true });
        const originalError = console.error;
        console.error = () => {};
        try {
            const { status, body } = await history(router, OWNER);
            assert.equal(status, 500);
            assert.deepEqual(body, { error: "Internal server error." });
        } finally {
            console.error = originalError;
        }
    });
});
