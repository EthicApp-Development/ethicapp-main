// The dashboard's copy of an activity's responses and the responses the
// teacher's `onResponseSubmitted` notice brings (#1378, epic #1364).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    mergeSubmittedResponse,
    phaseResponses,
    submittedResponse,
} from "../submitted-responses.js";

function notice(overrides = {}) {
    return {
        itemInstanceId: 80,
        itemKey:        "k80",
        userId:         5,
        groupId:        null,
        body:           { value: 3 },
        iteration:      1,
        submittedAt:    "2026-12-22T10:00:00.000Z",
        phaseId:        40,
        // The legacy fields #1380 removes.
        type:           "semantic_differential",
        uid:            5,
        did:            80,
        sel:            3,
        comment:        null,
        ...overrides,
    };
}

describe("submittedResponse", () => {
    it("keeps the generic fields only", () => {
        assert.deepEqual(submittedResponse(notice()), {
            itemInstanceId: 80, itemKey: "k80", userId: 5, groupId: null,
            body: { value: 3 }, iteration: 1, submittedAt: "2026-12-22T10:00:00.000Z",
        });
    });

    it("refuses a notice without its phase, item instance or participant", () => {
        assert.equal(submittedResponse(notice({ phaseId: null })), null);
        assert.equal(submittedResponse(notice({ itemInstanceId: undefined, did: 80 })), null);
        assert.equal(submittedResponse(notice({ userId: undefined, uid: 5 })), null);
    });
});

describe("mergeSubmittedResponse", () => {
    it("adds a new response to its phase, and a phase it does not hold yet", () => {
        const phases = [{ phaseId: 40, phaseNumber: 1, responses: [] }];
        assert.equal(mergeSubmittedResponse(phases, notice()), true);
        assert.equal(mergeSubmittedResponse(phases, notice({ phaseId: 41, itemInstanceId: 90 }),
            { phaseNumber: 2 }), true);

        assert.equal(phaseResponses(phases, 40).length, 1);
        assert.deepEqual(phases[1].phaseNumber, 2);
        assert.equal(phaseResponses(phases, "41")[0].itemInstanceId, 90);
    });

    it("replaces the participant's earlier iteration and keeps a later one", () => {
        const phases = [{ phaseId: 40, responses: [] }];
        mergeSubmittedResponse(phases, notice());
        mergeSubmittedResponse(phases, notice({ iteration: 3, body: { value: 6, justification: "Ya" } }));
        assert.equal(mergeSubmittedResponse(phases, notice({ iteration: 2, body: { value: 1 } })), false);

        assert.equal(phases[0].responses.length, 1);
        assert.deepEqual(phases[0].responses[0].body, { value: 6, justification: "Ya" });
        assert.equal(phases[0].responses[0].iteration, 3);
        assert.equal("sel" in phases[0].responses[0], false);
    });

    it("keeps responses to other items and participants apart", () => {
        const phases = [];
        mergeSubmittedResponse(phases, notice());
        mergeSubmittedResponse(phases, notice({ itemInstanceId: 81 }));
        mergeSubmittedResponse(phases, notice({ userId: 6 }));
        assert.equal(phaseResponses(phases, 40).length, 3);
        assert.deepEqual(phaseResponses(phases, 99), []);
    });
});
