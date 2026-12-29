// The restart of the phase in progress (epic #1414, #1423, contract 26).
import assert from "node:assert/strict";
import { describe, it } from "vitest";

import {
    RESTART_REASON_MAX_LENGTH,
    restartExpectedStartedAt,
    restartImpact,
    restartReason,
} from "../phaseRestartRules.js";

describe("restartImpact", () => {
    it("counts the phase's responses, who gave them and its rooms' messages", () => {
        const responses = [
            { phaseId: 41, responses: [
                { itemInstanceId: 1, userId: 5 }, { itemInstanceId: 2, userId: 5 },
                { itemInstanceId: 1, userId: 6 },
            ] },
            { phaseId: 40, responses: [{ itemInstanceId: 9, userId: 7 }] },
        ];
        const phaseData = {
            descriptor:       { id: 41 },
            chatMessageCount: [
                { chatRoomId: 3, userId: 5, messageCount: 4 },
                { chatRoomId: 3, userId: null, messageCount: "2" },
            ],
        };
        assert.deepEqual(restartImpact(phaseData, responses),
            { responses: 3, participants: 2, messages: 6 });
    });

    it("counts every iteration of the answers that move, not only the latest (#1440)", () => {
        const responses = [{ phaseId: 41, responses: [
            { itemInstanceId: 1, userId: 5, iteration: 3 },
            { itemInstanceId: 2, userId: 5, iteration: 1 },
            { itemInstanceId: 1, userId: 6, iteration: "2" },
            { itemInstanceId: 2, userId: 6, iteration: null },
        ] }];
        assert.deepEqual(restartImpact({ descriptor: { id: 41 } }, responses),
            { responses: 7, participants: 2, messages: 0 });
    });

    it("counts nothing without data", () => {
        assert.deepEqual(restartImpact(null, null), { responses: 0, participants: 0, messages: 0 });
        assert.deepEqual(restartImpact({ descriptor: { id: 41 }, chatMessageCount: null }, []),
            { responses: 0, participants: 0, messages: 0 });
    });
});

describe("restartExpectedStartedAt", () => {
    const clock = { phaseId: 41, startedAt: "2026-12-24T10:00:00.000Z", finished: false };

    it("takes the clock's start while it describes the phase", () => {
        assert.equal(restartExpectedStartedAt(clock, 41), clock.startedAt);
        assert.equal(restartExpectedStartedAt(clock, "41"), clock.startedAt);
    });

    it("gives null for another phase, a finished activity or no start", () => {
        assert.equal(restartExpectedStartedAt(clock, 42), null);
        assert.equal(restartExpectedStartedAt({ ...clock, finished: true }, 41), null);
        assert.equal(restartExpectedStartedAt({ ...clock, startedAt: null }, 41), null);
        assert.equal(restartExpectedStartedAt({ ...clock, startedAt: "soon" }, 41), null);
        assert.equal(restartExpectedStartedAt(null, 41), null);
    });
});

describe("restartReason", () => {
    it("trims, empties to null and cuts to the routes' limit", () => {
        assert.equal(restartReason("  Wrong case  "), "Wrong case");
        assert.equal(restartReason("   "), null);
        assert.equal(restartReason(undefined), null);
        assert.equal(restartReason("x".repeat(600)).length, RESTART_REASON_MAX_LENGTH);
        assert.equal(RESTART_REASON_MAX_LENGTH, 500);
    });
});
