// GET /activities/:session_id/corrections (epic #1414, #1423, wave 4
// contract 25): role P first, then the activity owner check, then the read;
// and the helper's mapping of rows to the response. The owner check and the
// database are fakes here; the integration suite
// (correction-history.integration-test.mjs) runs them against PostgreSQL.
/* global console */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createCorrectionHistoryRouter } from "../correction-history.js";
import {
    ACTIVITY_EXISTS_SQL,
    ITEM_REVISIONS_SQL,
    PHASE_RESTARTS_SQL,
    correctionHistoryItems,
    correctionHistoryRestarts,
    readCorrectionHistory,
} from "../../../helpers/correction-history.js";
import { requestRouter } from "../../__tests__/fake-pg-pool.mjs";

const OWNER = Object.freeze({ uid: 5, role: "P" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });
const HISTORY = Object.freeze({
    items:    [{ itemInstanceId: 21, revision: 2 }],
    restarts: [{ id: 3, phaseId: 40 }],
});

function setup({ owns = true, history = HISTORY, fail = false } = {}) {
    const calls = { owner: [], history: [] };
    const router = createCorrectionHistoryRouter({
        requireOwner: async (req, res, sessionId) => {
            calls.owner.push(sessionId);
            if (!owns) {
                res.status(404).json({ error: "Session not found." });
                return null;
            }
            return { sessionId: Number(sessionId) };
        },
        readHistory: async (sessionId) => {
            calls.history.push(sessionId);
            if (fail) {
                throw new Error("database down");
            }
            return history;
        },
    });
    return { calls, router };
}

const read = (router, session, path = "/activities/10/corrections") =>
    requestRouter(router, { path, session });

describe("GET /activities/:session_id/corrections", () => {
    it("returns the history to the activity's teacher", async () => {
        const { calls, router } = setup();

        const { status, body } = await read(router, OWNER);

        assert.equal(status, 200);
        assert.deepEqual(body, HISTORY);
        assert.deepEqual(calls.owner, ["10"]);
        assert.deepEqual(calls.history, [10]);
    });

    it("refuses a student with 403 before any check", async () => {
        const { calls, router } = setup();

        const { status } = await read(router, STUDENT);

        assert.equal(status, 403);
        assert.deepEqual(calls.owner, []);
    });

    it("refuses a request without a session user with 401", async () => {
        const { calls, router } = setup();

        const { status } = await read(router, {});

        assert.equal(status, 401);
        assert.deepEqual(calls.owner, []);
    });

    it("answers another teacher's activity with the owner check's 404, reading nothing", async () => {
        const { calls, router } = setup({ owns: false });

        const { status, body } = await read(router, { uid: 6, role: "P" });

        assert.equal(status, 404);
        assert.deepEqual(body, { error: "Session not found." });
        assert.deepEqual(calls.history, []);
    });

    it("answers a session without an activity with 404 ACTIVITY_NOT_FOUND", async () => {
        const { router } = setup({ history: null });

        const { status, body } = await read(router, OWNER);

        assert.equal(status, 404);
        assert.equal(body.code, "ACTIVITY_NOT_FOUND");
    });

    it("answers a failed read with 500", async () => {
        const { router } = setup({ fail: true });
        const original = console.error;
        console.error = () => {};
        try {
            const { status } = await read(router, OWNER);
            assert.equal(status, 500);
        } finally {
            console.error = original;
        }
    });
});

describe("correction history rows", () => {
    it("maps item revisions with ISO times, null reasons and no user ids", () => {
        const items = correctionHistoryItems([{
            item_instance_id: "21",
            phase_id:         "40",
            phase_number:     "2",
            item_key:         "0c9f0b6e-8d4e-4a7b-9c1d-2f3e4a5b6c7d",
            revision:         "3",
            corrected_at:     new Date("2026-12-24T10:00:00.000Z"),
            reason:           "",
            superseded:       true,
            corrected_by:     5,
        }]);

        assert.deepEqual(items, [{
            itemInstanceId: 21,
            phaseId:        40,
            phaseNumber:    2,
            itemKey:        "0c9f0b6e-8d4e-4a7b-9c1d-2f3e4a5b6c7d",
            revision:       3,
            correctedAt:    "2026-12-24T10:00:00.000Z",
            reason:         null,
            superseded:     true,
        }]);
    });

    it("maps restarts with their counts", () => {
        const restarts = correctionHistoryRestarts([{
            id:                    7,
            phase_id:              40,
            phase_number:          2,
            restarted_at:          "2026-12-24T10:05:00.000Z",
            reason:                "Groups were wrong",
            structural_correction: false,
            superseded_instances:  "2",
            closed_rooms:          "3",
            cancelled_jobs:        "1",
            restarted_by:          5,
        }]);

        assert.deepEqual(restarts, [{
            id:                   7,
            phaseId:              40,
            phaseNumber:          2,
            restartedAt:          "2026-12-24T10:05:00.000Z",
            reason:               "Groups were wrong",
            structuralCorrection: false,
            supersededInstances:  2,
            closedRooms:          3,
            cancelledJobs:        1,
        }]);
    });

    it("reads nothing more for a session without an activity", async () => {
        const sqls = [];
        const query = async ({ sql, sqlParams }) => {
            sqls.push(sql);
            assert.equal(sqlParams.length, 1);
            return [];
        };

        assert.equal(await readCorrectionHistory(10, { query }), null);
        assert.deepEqual(sqls, [ACTIVITY_EXISTS_SQL]);
    });

    it("reads the revisions from 2 onwards and the restarts, oldest first", async () => {
        const query = async ({ sql }) => {
            if (sql === ACTIVITY_EXISTS_SQL) {
                return [{ found: 1 }];
            }
            if (sql === ITEM_REVISIONS_SQL) {
                return [{ item_instance_id: 1, phase_id:         2, phase_number:     1, item_key:         "k",
                    revision:         2, corrected_at:     null, reason:           "why", superseded:       false }];
            }
            assert.equal(sql, PHASE_RESTARTS_SQL);
            return [];
        };

        const history = await readCorrectionHistory(10, { query });

        assert.equal(history.items.length, 1);
        assert.equal(history.items[0].reason, "why");
        assert.deepEqual(history.restarts, []);
        assert.match(ITEM_REVISIONS_SQL, /r\.revision >= 2/u);
        assert.match(ITEM_REVISIONS_SQL, /ORDER BY r\.corrected_at ASC/u);
        assert.match(PHASE_RESTARTS_SQL, /ORDER BY pr\.restarted_at ASC, pr\.id ASC/u);
        assert.doesNotMatch(`${ITEM_REVISIONS_SQL}${PHASE_RESTARTS_SQL}`, /corrected_by|restarted_by/u);
    });
});
