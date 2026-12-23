// The correction routes of a running activity (epic #1414, #1418):
// PATCH /activities/:session_id/items/:item_instance_id,
// PATCH /activities/:session_id/phases/:phase_id/items/:item_key and
// PATCH /activities/:session_id/phases/:phase_id/instructions. Only the
// activity's owner may correct (another teacher gets the same 404 as an
// unknown session), the body is checked before any lookup, each outcome of
// the corrector has its status and code, and the definition a correction
// replaced stays out of the answer. The owner check runs against a fake pg
// pool and the corrector is a fake; the transactions are covered by
// activity-corrections.integration-test.mjs.
import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";

import { createCorrectionsRouter, MAX_CORRECTION_REASON_LENGTH } from "../corrections.js";
import { SESSION_OWNERSHIP_SQL } from "../../../helpers/activity-owner-helper.js";
import { installFakePgPool, requestRouter } from "../../__tests__/fake-pg-pool.mjs";

const OWNER = Object.freeze({ uid: 5, role: "P" });
const OTHER_TEACHER = Object.freeze({ uid: 6, role: "P" });
const STUDENT = Object.freeze({ uid: 9, role: "A" });
const SESSION_ID = 10;
const PHASE_KEY = "00000000-0000-4000-8000-000000000002";
const ITEM_KEY = "00000000-0000-4000-8000-000000000021";
const DEFINITION = Object.freeze({ q_text: "Is it fair?" });

const db = installFakePgPool((sql, params = []) => {
    if (sql !== SESSION_OWNERSHIP_SQL) {
        throw new Error(`Unexpected SQL: ${sql}`);
    }
    const [sessionId, requesterId] = params.map(Number);
    return sessionId === SESSION_ID
        ? [{ session_id: SESSION_ID, owned: requesterId === OWNER.uid }]
        : [];
});

after(() => {
    db.restore();
});

let calls;
let outcome;

const fakeCorrector = {
    async correctItemInstance(request) {
        calls.push(["item", request]);
        return outcome;
    },
    async correctSnapshotItem(request) {
        calls.push(["snapshot-item", request]);
        return outcome;
    },
    async correctPhaseInstructions(request) {
        calls.push(["instructions", request]);
        return outcome;
    },
};
const router = createCorrectionsRouter({ corrector: fakeCorrector });

function patch(path, body, session = OWNER) {
    return requestRouter(router, { method: "PATCH", path, body, session });
}

const ITEM_PATH = `/activities/${SESSION_ID}/items/300`;
const SNAPSHOT_ITEM_PATH = `/activities/${SESSION_ID}/phases/${PHASE_KEY}/items/${ITEM_KEY}`;
const INSTRUCTIONS_PATH = `/activities/${SESSION_ID}/phases/102/instructions`;

beforeEach(() => {
    calls = [];
    db.reset();
    outcome = { status: "corrected", sessionId: SESSION_ID, before: { q_text: "Old" } };
});

describe("who may correct", () => {
    for (const [path, body] of [
        [ITEM_PATH, { definition: DEFINITION }],
        [SNAPSHOT_ITEM_PATH, { definition: DEFINITION }],
        [INSTRUCTIONS_PATH, { instructions: "Read." }],
    ]) {
        it(`${path}: 403 for a student, 404 for another teacher and an unknown session`,
            async () => {
                const student = await patch(path, body, STUDENT);
                assert.equal(db.queries.length, 0, "the student is refused before any lookup");
                const other = await patch(path, body, OTHER_TEACHER);
                const unknown = await patch(path.replace(`/${SESSION_ID}/`, "/999/"), body);

                assert.equal(student.status, 403);
                assert.deepEqual([other.status, other.body], [404, { error: "Session not found." }]);
                assert.deepEqual([unknown.status, unknown.body],
                    [404, { error: "Session not found." }]);
                assert.deepEqual(calls, []);
            });
    }
});

describe("PATCH /activities/:session_id/items/:item_instance_id", () => {
    it("passes the correction on, and answers without the replaced definition", async () => {
        const response = await patch(ITEM_PATH, { definition: DEFINITION, reason: "  Typo " });

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, { status: "corrected", sessionId: SESSION_ID });
        assert.deepEqual(calls, [["item", {
            sessionId:      SESSION_ID,
            itemInstanceId: 300,
            teacherId:      OWNER.uid,
            definition:     DEFINITION,
            reason:         "Typo",
        }]]);
    });

    it("stores an empty reason as none", async () => {
        await patch(ITEM_PATH, { definition: DEFINITION, reason: "   " });
        assert.equal(calls[0][1].reason, null);
    });

    it("refuses a body without a definition object or with a bad reason, before any lookup",
        async () => {
            for (const body of [
                {},
                { definition: [] },
                { definition: "text" },
                { definition: DEFINITION, reason: 3 },
                { definition: DEFINITION, reason: "x".repeat(MAX_CORRECTION_REASON_LENGTH + 1) },
            ]) {
                const response = await patch(ITEM_PATH, body);
                assert.deepEqual([response.status, response.body.code], [400, "invalid-request"],
                    JSON.stringify(body).slice(0, 60));
            }
            assert.equal(db.queries.length, 0);
            assert.deepEqual(calls, []);
        });

    it("answers an item id that is not a positive integer as an unknown item", async () => {
        const response = await patch(`/activities/${SESSION_ID}/items/abc`, { definition: DEFINITION });
        assert.deepEqual([response.status, response.body.code], [404, "item-not-found"]);
        assert.deepEqual(calls, []);
    });

    const outcomes = [
        [{ status: "unchanged", sessionId: SESSION_ID, before: null }, 200, undefined],
        [{ status: "not_found" }, 404, undefined],
        [{ status: "not_launched" }, 404, "activity-not-found"],
        [{ status: "item_not_found" }, 404, "item-not-found"],
        [{ status: "finished" }, 409, "activity-finished"],
        [{ status: "archived" }, 409, "activity-archived"],
        [{ status: "superseded" }, 409, "item-superseded"],
        [{ status: "invalid", errors: [{ code: "schema-violation", path: "definition" }] }, 422,
            "invalid-correction"],
        [{ status: "structural", changedFields: ["points"] }, 422, "structural-change"],
    ];
    for (const [result, status, code] of outcomes) {
        it(`answers ${result.status} with ${status}${code ? ` ${code}` : ""}`, async () => {
            outcome = result;
            const response = await patch(ITEM_PATH, { definition: DEFINITION });
            assert.equal(response.status, status);
            assert.equal(response.body.code, code);
            if (result.status === "structural") {
                assert.deepEqual(response.body.changedFields, ["points"]);
            }
            if (result.status === "invalid") {
                assert.deepEqual(response.body.errors, result.errors);
            }
        });
    }

    it("answers 500 when the corrector throws", async () => {
        const failing = createCorrectionsRouter({
            corrector: {
                correctItemInstance: async () => {
                    throw new Error("down");
                },
            },
        });
        const originalError = console.error;
        console.error = () => {};
        try {
            const response = await requestRouter(failing, {
                method: "PATCH", path: ITEM_PATH, body: { definition: DEFINITION }, session: OWNER,
            });
            assert.equal(response.status, 500);
        } finally {
            console.error = originalError;
        }
    });
});

describe("PATCH /activities/:session_id/phases/:phase_id/items/:item_key", () => {
    it("passes a phase key and an item key on", async () => {
        const response = await patch(SNAPSHOT_ITEM_PATH, { definition: DEFINITION });
        assert.equal(response.status, 200);
        assert.deepEqual(calls, [["snapshot-item", {
            sessionId:  SESSION_ID,
            phase:      { phaseKey: PHASE_KEY },
            itemKey:    ITEM_KEY,
            teacherId:  OWNER.uid,
            definition: DEFINITION,
        }]]);
    });

    it("answers a bad phase reference or item key as unknown", async () => {
        const badPhase = await patch(`/activities/${SESSION_ID}/phases/nope/items/${ITEM_KEY}`,
            { definition: DEFINITION });
        const badItem = await patch(`/activities/${SESSION_ID}/phases/${PHASE_KEY}/items/12`,
            { definition: DEFINITION });
        assert.deepEqual([badPhase.status, badPhase.body.code], [404, "phase-not-found"]);
        assert.deepEqual([badItem.status, badItem.body.code], [404, "item-not-found"]);
        assert.deepEqual(calls, []);
    });

    it("answers a started phase with 409 and its id", async () => {
        outcome = { status: "phase_started", phaseId: 102 };
        const response = await patch(SNAPSHOT_ITEM_PATH, { definition: DEFINITION });
        assert.deepEqual([response.status, response.body.code, response.body.phaseId],
            [409, "phase-started", 102]);
    });
});

describe("PATCH /activities/:session_id/phases/:phase_id/instructions", () => {
    it("passes a stage id on, and leaves a missing content type out", async () => {
        const response = await patch(INSTRUCTIONS_PATH, { instructions: "Read." });
        assert.equal(response.status, 200);
        assert.deepEqual(calls, [["instructions", {
            sessionId:               SESSION_ID,
            phase:                   { phaseId: 102 },
            teacherId:               OWNER.uid,
            instructions:            "Read.",
            instructionsContentType: undefined,
        }]]);
    });

    it("refuses instructions that are not a string, and a content type the design refuses",
        async () => {
            const notText = await patch(INSTRUCTIONS_PATH, { instructions: null });
            const badType = await patch(INSTRUCTIONS_PATH,
                { instructions: "x", instructionsContentType: "text/html" });
            const nullType = await patch(INSTRUCTIONS_PATH,
                { instructions: "x", instructionsContentType: null });

            assert.deepEqual([notText.status, notText.body.code], [400, "invalid-request"]);
            assert.deepEqual([badType.status, badType.body.code], [422, "invalid-content-type"]);
            assert.deepEqual(badType.body.accepted, ["text/plain", "text/markdown"]);
            assert.deepEqual([nullType.status, nullType.body.code], [422, "invalid-content-type"]);
            assert.deepEqual(calls, []);
        });

    it("answers a finished phase with 409", async () => {
        outcome = { status: "phase_finished" };
        const response = await patch(INSTRUCTIONS_PATH, { instructions: "Read." });
        assert.deepEqual([response.status, response.body.code], [409, "phase-finished"]);
    });
});
