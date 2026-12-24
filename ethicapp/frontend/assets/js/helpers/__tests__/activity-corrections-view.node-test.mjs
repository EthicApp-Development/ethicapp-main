// The dashboard's Corrections tab (epic #1414, #1423): the phases with their
// status and items, and the history of corrections.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    correctionHistoryEntries,
    correctionPhaseRows,
    defaultCorrectionPhaseNumber,
} from "../activity-corrections-view.js";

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
const DESCRIPTOR = {
    status:       "in_progress",
    design:       DESIGN,
    currentPhase: { id: 41, number: 2 },
    phases:       [
        { id: 40, number: 1, items: [{ itemInstanceId: 100, itemKey: "a", itemType: SD, position: 0,
            definitionSchema: "semantic-differential/v1", definition: definition("A?"), revision: 1 }] },
        { id: 41, number: 2, items: [
            { itemInstanceId: 102, itemKey: "c", itemType: SD, position: 1,
                definitionSchema: "semantic-differential/v1", definition: definition("C?"), revision: 1 },
            { itemInstanceId: 101, itemKey: "b", itemType: SD, position: 0,
                definitionSchema: "semantic-differential/v1",
                definition: definition("B corrected?", { just_required: true }), revision: 3 },
        ] },
    ],
};

describe("correctionPhaseRows", () => {
    it("lists every design phase with its status, instances or snapshot items", () => {
        const rows = correctionPhaseRows(DESIGN, DESCRIPTOR);
        assert.deepEqual(rows.map(row => [row.number, row.key, row.status, row.stageId, row.mode]), [
            [1, "p1", "finished", 40, "individual"],
            [2, "p2", "current", 41, "team"],
            [3, "p3", "pending", null, "individual"],
        ]);
        assert.deepEqual(rows[1].items.map(item => [item.number, item.key, item.itemInstanceId, item.revision,
            item.plainText, item.justify]), [
            [1, "b", 101, 3, "B corrected?", true],
            [2, "c", 102, 1, "C?", false],
        ]);
        assert.equal(rows[1].instructionsContentType, "text/markdown");
        assert.equal(rows[1].snapshotItems, DESIGN.phases[1].items);
        assert.deepEqual(rows[2].items.map(item => [item.key, item.itemInstanceId, item.revision,
            item.correctable]), [["d", null, 1, true], ["e", null, 1, false]]);
        assert.equal(rows[1].items[0].definitionSchema, "semantic-differential/v1");
    });

    it("is empty without a design", () => {
        assert.deepEqual(correctionPhaseRows(null, DESCRIPTOR), []);
    });

    it("opens on the dashboard's selected phase, else the current one", () => {
        const rows = correctionPhaseRows(DESIGN, DESCRIPTOR);
        assert.equal(defaultCorrectionPhaseNumber(rows, 40), 1);
        assert.equal(defaultCorrectionPhaseNumber(rows, null), 2);
        assert.equal(defaultCorrectionPhaseNumber(rows, 999), 2);
        assert.equal(defaultCorrectionPhaseNumber(correctionPhaseRows(DESIGN, { currentPhase: null }), null), 1);
        assert.equal(defaultCorrectionPhaseNumber([], null), null);
    });
});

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
