// POST /activities/:session_id/phases/:phase_id/restart (#1417, epic #1414):
// only the owner of the phase's activity restarts it, the body carries an
// optional reason and expected start, and each outcome of the restarter
// (helpers/phase-restart-helper.js) maps to its status and code. PostgreSQL
// is a fake pg pool that answers the ownership check, and the restarter a
// fake, so nothing here needs a database or Redis.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import { createPhaseStartRouter } from "../activities/phase-start.js";
import { PHASE_OWNERSHIP_SQL } from "../../helpers/activity-owner-helper.js";
import { RESTART_REASON_MAX_LENGTH } from "../../helpers/phase-restart-helper.js";
import { installFakePgPool, requestRouter } from "./fake-pg-pool.mjs";

const OWNER = Object.freeze({ uid: 5, role: "P" });
const OTHER_TEACHER = Object.freeze({ uid: 6, role: "P" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });

const SESSION_ID = 10;
const PHASE_ID = 100;
const OTHER_PHASE_ID = 300;

// Phase id => its session and creator.
const phases = new Map([
    [PHASE_ID, { sessionId: SESSION_ID, creator: OWNER.uid }],
    [OTHER_PHASE_ID, { sessionId: 30, creator: OTHER_TEACHER.uid }],
]);

const db = installFakePgPool((sql, params = []) => {
    if (sql === PHASE_OWNERSHIP_SQL) {
        const phase = phases.get(Number(params[0]));
        return phase
            ? [{ session_id: phase.sessionId, owned: phase.creator === Number(params[1]) }]
            : [];
    }
    return [];
});

after(() => {
    db.restore();
});

const RESTARTED = Object.freeze({
    status:    "restarted",
    sessionId: SESSION_ID,
    phase:     { id: PHASE_ID, number: 2 },
    clock:     { startedAt: "2026-12-23T10:05:00.000Z", endsAt: "2026-12-23T10:15:00.000Z" },
    restart:   {
        id:                    900,
        restartedAt:           "2026-12-23T10:05:00.000Z",
        structuralCorrection:  false,
        supersededInstances:   2,
        createdInstances:      2,
        closedRooms:           3,
        openedRooms:           3,
        cancelledJobs:         1,
        supersededInstanceIds: [31, 32],
        closedRoomIds:         [41, 42, 43],
    },
    hooks: Promise.resolve(),
});

function fakeRestarter(result = RESTARTED) {
    const calls = [];
    return {
        calls,
        restartPhase: async (request) => {
            calls.push(request);
            if (result instanceof Error) {
                throw result;
            }
            return result;
        },
    };
}

let restarter = fakeRestarter();

beforeEach(() => {
    db.reset();
    restarter = fakeRestarter();
});

function restart(session, { sessionId = SESSION_ID, phaseId = PHASE_ID, body = {} } = {}) {
    return requestRouter(createPhaseStartRouter({ phaseRestarter: restarter }), {
        method: "POST",
        path:   `/activities/${sessionId}/phases/${phaseId}/restart`,
        body,
        session,
    });
}

describe("POST /activities/:session_id/phases/:phase_id/restart (#1417)", () => {
    it("restarts the owner's phase and answers 200 with the counts", async () => {
        const response = await restart(OWNER, { body: { reason: "  Wrong poles  " } });

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, {
            status:  "ok",
            phase:   { id: PHASE_ID, number: 2 },
            clock:   RESTARTED.clock,
            restart: {
                id:                  900,
                restartedAt:         RESTARTED.restart.restartedAt,
                supersededInstances: 2,
                createdInstances:    2,
                closedRooms:         3,
                openedRooms:         3,
                cancelledJobs:       1,
            },
        });
        assert.deepEqual(restarter.calls, [{
            sessionId:         SESSION_ID,
            phaseId:           PHASE_ID,
            teacherId:         OWNER.uid,
            reason:            "Wrong poles",
            expectedStartedAt: undefined,
        }]);
    });

    it("passes the expected start, normalized, or null", async () => {
        await restart(OWNER, { body: { expectedStartedAt: "2026-12-23T07:00:00.123-03:00" } });
        await restart(OWNER, { body: { expectedStartedAt: null } });

        assert.deepEqual(restarter.calls.map(call => call.expectedStartedAt),
            ["2026-12-23T10:00:00.123Z", null]);
        assert.deepEqual(restarter.calls.map(call => call.reason), [null, null]);
    });

    it("refuses an invalid body with 400 before any lookup", async () => {
        const bodies = [
            { reason: 12 },
            { reason: "x".repeat(RESTART_REASON_MAX_LENGTH + 1) },
            { expectedStartedAt: "yesterday" },
            { expectedStartedAt: 1700000000000 },
        ];
        for (const body of bodies) {
            const response = await restart(OWNER, { body });
            assert.equal(response.status, 400, JSON.stringify(body));
            assert.equal(response.body.code, "INVALID_REQUEST", JSON.stringify(body));
        }
        assert.equal(db.queries.length, 0);
        assert.equal(restarter.calls.length, 0);
    });

    it("refuses a student with 403 and no user with 401, before any lookup", async () => {
        assert.equal((await restart(STUDENT)).status, 403);
        assert.equal((await restart(null)).status, 401);
        assert.equal(db.queries.length, 0);
        assert.equal(restarter.calls.length, 0);
    });

    it("answers 404 for an unknown phase, another teacher's, and one of another session",
        async () => {
            const unknown = await restart(OWNER, { phaseId: 999 });
            const others = await restart(OWNER, { sessionId: 30, phaseId: OTHER_PHASE_ID });
            const mismatch = await restart(OWNER, { sessionId: 30 });
            const notANumber = await restart(OWNER, { sessionId: "abc" });

            // The ownership check (helpers/activity-owner-helper.js) answers an
            // unknown phase and another teacher's; the route, with its code
            // (wave 3 contract 18), a phase of another session.
            for (const response of [unknown, others]) {
                assert.equal(response.status, 404);
                assert.deepEqual(response.body, { error: "Phase not found." });
            }
            for (const response of [mismatch, notANumber]) {
                assert.equal(response.status, 404);
                assert.deepEqual(response.body,
                    { error: "Phase not found.", code: "PHASE_NOT_FOUND" });
            }
            assert.equal(restarter.calls.length, 0);
        });

    const refusals = [
        [{ status: "not_found" }, 404, "PHASE_NOT_FOUND"],
        [{ status: "phase_not_found" }, 404, "PHASE_NOT_FOUND"],
        [{ status: "not_launched" }, 404, "ACTIVITY_NOT_FOUND"],
        [{ status: "finished" }, 409, "ACTIVITY_FINISHED"],
        [{ status: "archived" }, 409, "ACTIVITY_ARCHIVED"],
        [{ status: "not_current" }, 409, "PHASE_NOT_CURRENT"],
        [{ status: "changed", startedAt: "2026-12-23T10:05:00.000Z" }, 409, "PHASE_RESTARTED"],
        [{ status: "invalid_design", problem: "No mode." }, 422, "INVALID_PHASE_DESIGN"],
    ];
    for (const [result, status, code] of refusals) {
        it(`answers ${result.status} with ${status}${code ? ` ${code}` : ""}`, async () => {
            restarter = fakeRestarter(result);

            const response = await restart(OWNER);

            assert.equal(response.status, status);
            assert.equal(response.body.code, code);
            if (result.status === "changed") {
                assert.equal(response.body.startedAt, result.startedAt);
            }
            if (result.status === "invalid_design") {
                assert.equal(response.body.error, "No mode.");
            }
        });
    }

    it("answers 500 when the restart throws", async () => {
        restarter = fakeRestarter(new Error("boom"));
        const originalError = console.error;
        console.error = () => {};
        try {
            const response = await restart(OWNER);
            assert.equal(response.status, 500);
        } finally {
            console.error = originalError;
        }
    });
});
