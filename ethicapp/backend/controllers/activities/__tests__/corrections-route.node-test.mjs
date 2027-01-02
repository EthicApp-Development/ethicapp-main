// The correction routes of a running activity (epic #1414, #1418):
// PATCH /activities/:session_id/items/:item_instance_id,
// PATCH /activities/:session_id/phases/:phase_id/items/:item_key,
// PATCH /activities/:session_id/phases/:phase_id/instructions, and the
// structural correction of #1420, PUT /activities/:session_id/phases/
// :phase_id/items, with `applyToDesign` on all four. Only the
// activity's owner may correct (another teacher gets the same 404 as an
// unknown session), the body is checked before any lookup, each outcome of
// the corrector has its status and code, and the definition a correction
// replaced stays out of the answer. The owner check runs against a fake pg
// pool and the correctors are fakes; the transactions are covered by
// activity-corrections.integration-test.mjs and
// structural-corrections.integration-test.mjs.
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
const fakeStructuralCorrector = {
    async correctPhaseItems(request) {
        calls.push(["phase-items", request]);
        return outcome;
    },
};
const router = createCorrectionsRouter({
    corrector:           fakeCorrector,
    structuralCorrector: fakeStructuralCorrector,
});

function patch(path, body, session = OWNER) {
    return requestRouter(router, { method: "PATCH", path, body, session });
}

function put(path, body, session = OWNER) {
    return requestRouter(router, { method: "PUT", path, body, session });
}

const ITEM_PATH = `/activities/${SESSION_ID}/items/300`;
const SNAPSHOT_ITEM_PATH = `/activities/${SESSION_ID}/phases/${PHASE_KEY}/items/${ITEM_KEY}`;
const INSTRUCTIONS_PATH = `/activities/${SESSION_ID}/phases/102/instructions`;
const PHASE_ITEMS_PATH = `/activities/${SESSION_ID}/phases/${PHASE_KEY}/items`;
const ITEMS = Object.freeze([{ key: ITEM_KEY, definition: DEFINITION }]);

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
            applyToDesign:  false,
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
                assert.deepEqual([response.status, response.body.code], [400, "INVALID_REQUEST"],
                    JSON.stringify(body).slice(0, 60));
            }
            assert.equal(db.queries.length, 0);
            assert.deepEqual(calls, []);
        });

    it("answers an item id that is not a positive integer as an unknown item", async () => {
        const response = await patch(`/activities/${SESSION_ID}/items/abc`, { definition: DEFINITION });
        assert.deepEqual([response.status, response.body.code], [404, "ITEM_NOT_FOUND"]);
        assert.deepEqual(calls, []);
    });

    const outcomes = [
        [{ status: "unchanged", sessionId: SESSION_ID, before: null }, 200, undefined],
        [{ status: "not_found" }, 404, undefined],
        [{ status: "not_launched" }, 404, "ACTIVITY_NOT_FOUND"],
        [{ status: "item_not_found" }, 404, "ITEM_NOT_FOUND"],
        [{ status: "finished" }, 409, "ACTIVITY_FINISHED"],
        [{ status: "archived" }, 409, "ACTIVITY_ARCHIVED"],
        [{ status: "superseded" }, 409, "ITEM_SUPERSEDED"],
        [{ status: "invalid", errors: [{ code: "schema-violation", path: "definition" }] }, 422,
            "INVALID_CORRECTION"],
        [{ status: "structural", changedFields: ["points"] }, 422, "STRUCTURAL_CHANGE"],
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
            sessionId:     SESSION_ID,
            phase:         { phaseKey: PHASE_KEY },
            itemKey:       ITEM_KEY,
            teacherId:     OWNER.uid,
            definition:    DEFINITION,
            applyToDesign: false,
        }]]);
    });

    it("answers a bad phase reference or item key as unknown", async () => {
        const badPhase = await patch(`/activities/${SESSION_ID}/phases/nope/items/${ITEM_KEY}`,
            { definition: DEFINITION });
        const badItem = await patch(`/activities/${SESSION_ID}/phases/${PHASE_KEY}/items/12`,
            { definition: DEFINITION });
        assert.deepEqual([badPhase.status, badPhase.body.code], [404, "PHASE_NOT_FOUND"]);
        assert.deepEqual([badItem.status, badItem.body.code], [404, "ITEM_NOT_FOUND"]);
        assert.deepEqual(calls, []);
    });

    it("answers a started phase with 409 and its id", async () => {
        outcome = { status: "phase_started", phaseId: 102 };
        const response = await patch(SNAPSHOT_ITEM_PATH, { definition: DEFINITION });
        assert.deepEqual([response.status, response.body.code, response.body.phaseId],
            [409, "PHASE_STARTED", 102]);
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
            hasInstructions:         undefined,
            applyToDesign:           false,
        }]]);
    });

    it("passes hasInstructions on to turn the instructions on or off (#1491)", async () => {
        for (const hasInstructions of [false, true]) {
            const response = await patch(INSTRUCTIONS_PATH,
                { instructions: "Read.", hasInstructions });
            assert.equal(response.status, 200);
        }
        assert.deepEqual(calls.map(([, request]) => request.hasInstructions), [false, true]);
    });

    it("refuses a hasInstructions that is not a boolean (#1491)", async () => {
        for (const hasInstructions of ["false", 0, null]) {
            const response = await patch(INSTRUCTIONS_PATH,
                { instructions: "Read.", hasInstructions });
            assert.deepEqual([response.status, response.body.code], [400, "INVALID_REQUEST"],
                JSON.stringify(hasInstructions));
        }
        assert.deepEqual(calls, []);
    });

    it("answers the corrected hasInstructions (#1491)", async () => {
        outcome = {
            status:                  "corrected",
            sessionId:               SESSION_ID,
            instructions:            "Read.",
            instructionsContentType: "text/plain",
            hasInstructions:         false,
            before:                  { instructions: "Read.", hasInstructions: true },
        };
        const response = await patch(INSTRUCTIONS_PATH,
            { instructions: "Read.", hasInstructions: false });
        assert.equal(response.status, 200);
        assert.equal(response.body.hasInstructions, false);
        assert.equal("before" in response.body, false);
    });

    it("refuses instructions that are not a string, and a content type the design refuses",
        async () => {
            const notText = await patch(INSTRUCTIONS_PATH, { instructions: null });
            const badType = await patch(INSTRUCTIONS_PATH,
                { instructions: "x", instructionsContentType: "text/html" });
            const nullType = await patch(INSTRUCTIONS_PATH,
                { instructions: "x", instructionsContentType: null });

            assert.deepEqual([notText.status, notText.body.code], [400, "INVALID_REQUEST"]);
            assert.deepEqual([badType.status, badType.body.code], [422, "INVALID_CONTENT_TYPE"]);
            assert.deepEqual(badType.body.accepted, ["text/plain", "text/markdown"]);
            assert.deepEqual([nullType.status, nullType.body.code], [422, "INVALID_CONTENT_TYPE"]);
            assert.deepEqual(calls, []);
        });

    it("answers a finished phase with 409", async () => {
        outcome = { status: "phase_finished" };
        const response = await patch(INSTRUCTIONS_PATH, { instructions: "Read." });
        assert.deepEqual([response.status, response.body.code], [409, "PHASE_FINISHED"]);
    });
});

describe("applyToDesign on every correction route (#1420)", () => {
    const routes = [
        ["item", () => patch(ITEM_PATH, { definition: DEFINITION, applyToDesign: true }),
            body => patch(ITEM_PATH, { definition: DEFINITION, ...body })],
        ["snapshot-item", () => patch(SNAPSHOT_ITEM_PATH,
            { definition: DEFINITION, applyToDesign: true }),
        body => patch(SNAPSHOT_ITEM_PATH, { definition: DEFINITION, ...body })],
        ["instructions", () => patch(INSTRUCTIONS_PATH,
            { instructions: "Read.", applyToDesign: true }),
        body => patch(INSTRUCTIONS_PATH, { instructions: "Read.", ...body })],
        ["phase-items", () => put(PHASE_ITEMS_PATH, { items: ITEMS, applyToDesign: true }),
            body => put(PHASE_ITEMS_PATH, { items: ITEMS, ...body })],
    ];

    for (const [kind, send, sendWith] of routes) {
        it(`${kind}: passes applyToDesign on and answers the carry as design`, async () => {
            const design = {
                applied: [{ phaseKey: PHASE_KEY, itemKey: ITEM_KEY }],
                skipped: [{ phaseKey: PHASE_KEY, itemKey: "other", reason: "item-changed" }],
            };
            outcome = { status: "corrected", sessionId: SESSION_ID, design };

            const response = await send();

            assert.equal(response.status, 200);
            assert.deepEqual(response.body.design, design);
            assert.equal(calls[0][0], kind);
            assert.equal(calls[0][1].applyToDesign, true);
        });

        it(`${kind}: refuses an applyToDesign that is not a boolean, before any lookup`,
            async () => {
                for (const value of ["yes", 1, {}]) {
                    const response = await sendWith({ applyToDesign: value });
                    assert.deepEqual([response.status, response.body.code],
                        [400, "INVALID_REQUEST"], String(value));
                }
                assert.equal(db.queries.length, 0);
                assert.deepEqual(calls, []);
            });
    }

    it("answers a carry error as design", async () => {
        outcome = {
            status: "corrected", sessionId: SESSION_ID, design: { error: "design-not-editable" },
        };
        const response = await patch(ITEM_PATH, { definition: DEFINITION, applyToDesign: true });
        assert.deepEqual([response.status, response.body.design],
            [200, { error: "design-not-editable" }]);
    });
});

describe("PUT /activities/:session_id/phases/:phase_id/items (#1420)", () => {
    it("passes the items, the restart, the reason and the phase on", async () => {
        const response = await put(`/activities/${SESSION_ID}/phases/102/items`,
            { items: ITEMS, restart: true, reason: "  Wrong scale " });

        assert.equal(response.status, 200);
        assert.deepEqual(calls, [["phase-items", {
            sessionId:         SESSION_ID,
            phase:             { phaseId: 102 },
            teacherId:         OWNER.uid,
            items:             ITEMS,
            restart:           true,
            reason:            "Wrong scale",
            applyToDesign:     false,
            expectedStartedAt: undefined,
        }]]);
    });

    it("passes the start the teacher saw, as the restart route reads it (#1423)", async () => {
        await put(PHASE_ITEMS_PATH,
            { items: ITEMS, restart: true, expectedStartedAt: "2026-12-24T10:00:00-03:00" });
        await put(PHASE_ITEMS_PATH, { items: ITEMS, restart: true, expectedStartedAt: null });
        assert.deepEqual(calls.map(([, request]) => request.expectedStartedAt),
            ["2026-12-24T13:00:00.000Z", null]);
    });

    it("refuses an expectedStartedAt that is not a time with 400 (#1423)", async () => {
        for (const expectedStartedAt of ["yesterday", 5, {}]) {
            const response = await put(PHASE_ITEMS_PATH,
                { items: ITEMS, restart: true, expectedStartedAt });
            assert.deepEqual([response.status, response.body.code], [400, "INVALID_REQUEST"]);
        }
        assert.deepEqual(calls, []);
    });

    it("answers a restart made since the start the teacher saw with 409 PHASE_RESTARTED and the new start (#1423)",
        async () => {
            outcome = { status:  "restart_refused",
                restart: { status: "changed", startedAt: "2026-12-24T13:05:00.000Z" } };
            const response = await put(PHASE_ITEMS_PATH,
                { items: ITEMS, restart: true, expectedStartedAt: "2026-12-24T13:00:00.000Z" });
            assert.deepEqual([response.status, response.body.code, response.body.startedAt],
                [409, "PHASE_RESTARTED", "2026-12-24T13:05:00.000Z"]);
        });

    it("defaults restart to false and the reason to none", async () => {
        await put(PHASE_ITEMS_PATH, { items: ITEMS });
        assert.deepEqual([calls[0][1].phase, calls[0][1].restart, calls[0][1].reason],
            [{ phaseKey: PHASE_KEY }, false, null]);
    });

    it("answers without the restart's hook promise", async () => {
        outcome = {
            status:    "corrected",
            sessionId: SESSION_ID,
            restarted: true,
            hooks:     Promise.resolve(),
        };
        const response = await put(PHASE_ITEMS_PATH, { items: ITEMS, restart: true });
        assert.equal(response.status, 200);
        assert.equal(Object.hasOwn(response.body, "hooks"), false);
    });

    it("refuses a bad body with 400 before any lookup", async () => {
        for (const body of [
            {},
            { items: {} },
            { items: ITEMS, restart: "yes" },
            { items: ITEMS, reason: 4 },
            { items: ITEMS, reason: "x".repeat(501) },
        ]) {
            const response = await put(PHASE_ITEMS_PATH, body);
            assert.deepEqual([response.status, response.body.code], [400, "INVALID_REQUEST"],
                JSON.stringify(body).slice(0, 60));
        }
        assert.equal(db.queries.length, 0);
        assert.deepEqual(calls, []);
    });

    it("refuses a student, another teacher and a bad phase reference", async () => {
        const student = await put(PHASE_ITEMS_PATH, { items: ITEMS }, STUDENT);
        const other = await put(PHASE_ITEMS_PATH, { items: ITEMS }, OTHER_TEACHER);
        const badPhase = await put(`/activities/${SESSION_ID}/phases/nope/items`,
            { items: ITEMS });

        assert.equal(student.status, 403);
        assert.deepEqual([other.status, other.body], [404, { error: "Session not found." }]);
        assert.deepEqual([badPhase.status, badPhase.body.code], [404, "PHASE_NOT_FOUND"]);
        assert.deepEqual(calls, []);
    });

    const change = { kind: "structural", changedFields: ["items"], items: {} };
    const outcomes = [
        [{ status: "phase_not_found" }, 404, "PHASE_NOT_FOUND"],
        [{ status: "not_launched" }, 404, "ACTIVITY_NOT_FOUND"],
        [{ status: "finished" }, 409, "ACTIVITY_FINISHED"],
        [{ status: "archived" }, 409, "ACTIVITY_ARCHIVED"],
        [{ status: "phase_finished" }, 409, "PHASE_FINISHED"],
        [{ status: "restart_required", phaseId: 102, phaseNumber: 2, change }, 409,
            "RESTART_REQUIRED"],
        [{ status: "invalid", errors: [{ code: "phase-setting-not-correctable", path: "mode" }] },
            422, "INVALID_CORRECTION"],
        [{
            status:      "missing_case_inputs",
            phaseNumber: 2,
            missing:     [{
                phaseIndex:     1, serviceId:      "tutor", key:            "glossary",
                documentSchema: "glossary/v1", status:         "absent",
            }],
        }, 422, "MISSING_CASE_INPUTS"],
        [{ status: "context_items_removed", serviceIds: ["tutor"], phaseKey: PHASE_KEY }, 422,
            "CONTEXT_ITEMS_REMOVED"],
        [{ status: "restart_refused", restart: { status: "not_current" } }, 409,
            "PHASE_NOT_CURRENT"],
        [{ status: "restart_refused", restart: { status: "changed", startedAt: null } }, 409,
            "PHASE_RESTARTED"],
        [{ status: "restart_refused", restart: { status: "invalid_design", problem: "No mode." } },
            422, "INVALID_PHASE_DESIGN"],
        [{ status: "restart_refused", restart: { status: "phase_not_found" } }, 404,
            "PHASE_NOT_FOUND"],
    ];
    for (const [result, status, code] of outcomes) {
        const name = result.restart ? `restart ${result.restart.status}` : result.status;
        it(`answers ${name} with ${status} ${code}`, async () => {
            outcome = result;
            const response = await put(PHASE_ITEMS_PATH, { items: ITEMS });
            assert.deepEqual([response.status, response.body.code], [status, code]);
            if (result.status === "restart_required") {
                assert.deepEqual(
                    [response.body.phaseId, response.body.phaseNumber, response.body.change],
                    [102, 2, change]);
            }
            if (result.status === "missing_case_inputs") {
                assert.deepEqual([response.body.phaseNumber, response.body.missing],
                    [2, result.missing]);
                assert.match(response.body.error, /phase 2, tutor: glossary/u);
            }
            if (result.status === "invalid") {
                assert.deepEqual(response.body.errors, result.errors);
            }
            if (result.status === "context_items_removed") {
                assert.deepEqual([response.body.serviceIds, response.body.phaseKey],
                    [["tutor"], PHASE_KEY]);
            }
            if (result.status === "restart_refused" && result.restart.status === "phase_not_found") {
                assert.deepEqual(response.body,
                    { error: "Phase not found.", code: "PHASE_NOT_FOUND" },
                    "the restart route's answer");
            }
        });
    }
});
