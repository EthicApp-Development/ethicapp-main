// The history of changes of a running activity (epic #1414, #1423), which
// the dashboard's Design tab lists (#1444). The tab's phases are tested in
// activity-design-view.node-test.mjs.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { correctionHistoryEntries } from "../activity-corrections-view.js";

const SD = "semantic-differential";
const definition = (text, extra = {}) => ({
    q_text: text, l_pole: "No", r_pole: "Yes", points: 5, just_required: false,
    justification_minimum_length_required: false, min_just_length: 0, ...extra,
});
const snapshotItem = (key, text) => ({
    key, type: SD, definitionSchema: "semantic-differential/v1", definition: definition(text),
});
const DESIGN = {
    phases: [
        { key: "p1", mode: "individual", instructions: "Read", items: [snapshotItem("a", "A?")] },
        { key: "p2", mode: "team", instructions: "**Discuss**", instructionsContentType: "text/markdown",
            items: [snapshotItem("b", "B?"), snapshotItem("c", "C?")] },
        { key: "p3", mode: "individual", instructions: "Again",
            items: [snapshotItem("d", "D?"), { key: "e", type: "rankable-list", definition: {} }] },
    ],
};

describe("correctionHistoryEntries", () => {
    it("lists revisions and restarts newest first, with the question's number and text", () => {
        const entries = correctionHistoryEntries({
            items: [
                { itemInstanceId: 101, phaseId: 41, phaseNumber: 2, itemKey: "b", revision: 2,
                    correctedAt: "2026-12-24T10:00:00.000Z", reason: "Typo", superseded: true },
                { itemInstanceId: 101, phaseId: 41, phaseNumber: 2, itemKey: "gone", revision: 3,
                    correctedAt: "2026-12-24T10:10:00.000Z", reason: null, superseded: false },
            ],
            restarts: [{ id: 7, phaseId: 41, phaseNumber: 2, restartedAt: "2026-12-24T10:05:00.000Z",
                reason: "Groups", structuralCorrection: true, supersededInstances: 2, closedRooms: 1,
                cancelledJobs: 0 }],
        }, DESIGN);
        assert.deepEqual(entries.map(entry => entry.id), ["revision-101-3", "restart-7", "revision-101-2"]);
        assert.deepEqual(entries[2].item, { number: 1, text: "B?" });
        assert.equal(entries[2].superseded, true);
        assert.equal(entries[0].item, null, "a question no longer in the phase");
        assert.deepEqual([entries[1].structuralCorrection, entries[1].supersededInstances, entries[1].closedRooms,
            entries[1].cancelledJobs, entries[1].reason], [true, 2, 1, 0, "Groups"]);
    });

    it("is empty without a history", () => {
        assert.deepEqual(correctionHistoryEntries(null, DESIGN), []);
    });
});
