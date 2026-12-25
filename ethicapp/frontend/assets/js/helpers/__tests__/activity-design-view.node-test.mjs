// The dashboard's Design tab (#1444, epic #1414): every phase of the
// activity's snapshot with its status, parameters, instructions and items,
// and the edit capabilities each element carries.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { STRUCTURE_CHANGE, activityDesignView } from "../activity-design-view.js";

const SD = "semantic-differential";
const definition = (text, extra = {}) => ({
    q_text: text, l_pole: "No", r_pole: "Yes", points: 5, just_required: false,
    justification_minimum_length_required: false, min_just_length: 0, ...extra,
});
const snapshotItem = (key, text, extra = {}) => ({
    key, type: SD, definitionSchema: "semantic-differential/v1", definition: definition(text, extra),
});
const DESIGN = {
    schemaVersion: "ethicapp-design/v2",
    phases:        [
        { key: "p1", mode: "individual", instructions: "Read", durationMinutes: 10,
            items: [snapshotItem("a", "A?")] },
        { key: "p2", mode: "team", instructions: "**Discuss**", instructionsContentType: "text/markdown",
            anonymous: true, chat: true, grouping_algorithm: "random", stdntAmount: 3,
            prevPhasesResponse: ["p1"],
            items: [snapshotItem("b", "B?"), snapshotItem("c", "C?")] },
        { key: "p3", mode: "individual", instructions: "Again",
            items: [snapshotItem("d", "D?", { just_required: true,
                justification_minimum_length_required: true, min_just_length: 12 }),
            { key: "e", type: "rankable-list", definition: {} }] },
    ],
};
const instance = (id, key, position, text, revision = 1, extra = {}) => ({
    itemInstanceId: id, itemKey: key, itemType: SD, position,
    definitionSchema: "semantic-differential/v1", definition: definition(text, extra), revision,
});
const descriptor = (overrides = {}) => ({
    status:       "in_progress",
    design:       DESIGN,
    currentPhase: { id: 41, number: 2 },
    phases:       [
        { id: 40, number: 1, items: [instance(100, "a", 0, "A?")] },
        { id: 41, number: 2, items: [
            instance(102, "c", 1, "C?"),
            instance(101, "b", 0, "B edited?", 3, { just_required: true }),
        ] },
    ],
    ...overrides,
});

describe("activityDesignView", () => {
    it("lists every design phase with its status, instances or snapshot items", () => {
        const { takesChanges, phases } = activityDesignView(DESIGN, descriptor());
        assert.equal(takesChanges, true);
        assert.deepEqual(phases.map(phase => [phase.number, phase.key, phase.status, phase.stageId,
            phase.mode, phase.statusKey]), [
            [1, "p1", "finished", 40, "individual", "corrections_phase_status_finished"],
            [2, "p2", "current", 41, "team", "corrections_phase_status_current"],
            [3, "p3", "pending", null, "individual", "corrections_phase_status_pending"],
        ]);
        assert.deepEqual(phases[1].items.map(item => [item.number, item.key, item.itemInstanceId,
            item.revision, item.edited, item.plainText, item.justify]), [
            [1, "b", 101, 3, true, "B edited?", true],
            [2, "c", 102, 1, false, "C?", false],
        ]);
        assert.equal(phases[1].instructions, "**Discuss**");
        assert.equal(phases[1].instructionsContentType, "text/markdown");
        assert.equal(phases[1].snapshotItems, DESIGN.phases[1].items, "the structural dialogs' form");
        assert.equal(phases[1].designPhase, DESIGN.phases[1], "for its external services");
        assert.deepEqual(phases[2].items.map(item => [item.key, item.itemInstanceId, item.revision,
            item.available]), [["d", null, 1, true], ["e", null, 1, false]]);
        assert.equal(phases[2].items[0].minJustificationLength, 12);
        assert.equal(phases[2].unavailableItemCount, 1);
        assert.equal(phases[1].items[0].definitionSchema, "semantic-differential/v1");
    });

    it("gives each phase's parameters as the phase description shows them", () => {
        const { phases } = activityDesignView(DESIGN, descriptor());
        assert.deepEqual(phases[0].parameters, {
            modeLabelKey: "individual", durationMinutes: 10, team: false, anonymous: null, chat: null,
            groupingLabelKey: null, groupSize: null, previousPhaseNumbers: [],
        });
        assert.deepEqual(phases[1].parameters, {
            modeLabelKey: "team", durationMinutes: null, team: true, anonymous: true, chat: true,
            groupingLabelKey: "random", groupSize: 3, previousPhaseNumbers: [1],
        });
    });

    it("lets the phase in progress and the later ones take every change", () => {
        const { phases: [, current, pending] } = activityDesignView(DESIGN, descriptor());
        assert.deepEqual(current.capabilities, { instructions: true, questions: true });
        assert.deepEqual(pending.capabilities, { instructions: true, questions: true });
        assert.deepEqual(current.items[0].capabilities,
            { text: true, structure: STRUCTURE_CHANGE.RESTART });
        assert.deepEqual(pending.items[0].capabilities,
            { text: true, structure: STRUCTURE_CHANGE.DEFERRED });
        assert.equal(current.helpKey, "corrections_phase_help_current");
        assert.equal(pending.helpKey, "corrections_phase_help_pending");
    });

    it("lets a finished phase take only its items' text changes, through their instances", () => {
        const { phases: [finished] } = activityDesignView(DESIGN, descriptor());
        assert.deepEqual(finished.capabilities, { instructions: false, questions: false });
        assert.deepEqual(finished.items[0].capabilities,
            { text: true, structure: STRUCTURE_CHANGE.REFUSED });
        assert.equal(finished.items[0].itemInstanceId, 100);
        assert.equal(finished.helpKey, "corrections_phase_help_finished");

        const withoutInstance = activityDesignView(DESIGN, descriptor({
            phases: [{ id: 40, number: 1, items: [{ ...instance(100, "a", 0, "A?"), itemInstanceId: "x" }] },
                { id: 41, number: 2, items: [] }],
        }));
        assert.equal(withoutInstance.phases[0].items[0].capabilities.text, false);
    });

    it("gives an item of a type that takes no change no capability", () => {
        const { phases: [, , pending] } = activityDesignView(DESIGN, descriptor());
        assert.deepEqual(pending.items[1].capabilities,
            { text: false, structure: STRUCTURE_CHANGE.REFUSED });
    });

    it("gives a started phase's item without an instance no capability", () => {
        const { phases: [, current] } = activityDesignView(DESIGN, descriptor({
            phases: [{ id: 40, number: 1, items: [] },
                { id: 41, number: 2, items: [{ ...instance(101, "b", 0, "B?"), itemInstanceId: "x" }] }],
        }));
        assert.equal(current.items[0].capabilities.text, false);
    });

    it("gives nothing once the activity is finished or archived", () => {
        for (const overrides of [{ status: "finished" }, { archived: true }]) {
            const { takesChanges, phases } = activityDesignView(DESIGN, descriptor(overrides));
            assert.equal(takesChanges, false);
            for (const phase of phases) {
                assert.deepEqual(phase.capabilities, { instructions: false, questions: false });
                assert.equal(phase.helpKey, null);
                assert.ok(phase.items.every(item => item.capabilities.text === false
                    && item.capabilities.structure === STRUCTURE_CHANGE.REFUSED));
            }
        }
        const finished = activityDesignView(DESIGN, descriptor({ status: "finished" }));
        assert.deepEqual(finished.phases.map(phase => phase.status), ["finished", "finished", "pending"],
            "a finished activity has no phase in progress");
    });

    it("lists the snapshot before the first phase, every phase pending", () => {
        const { phases } = activityDesignView(DESIGN, { status: "initiated", design: DESIGN,
            currentPhase: null, phases: [] });
        assert.deepEqual(phases.map(phase => phase.status), ["pending", "pending", "pending"]);
        assert.ok(phases.every(phase => phase.capabilities.questions));
    });

    it("is empty without a design", () => {
        assert.deepEqual(activityDesignView(null, descriptor()).phases, []);
        assert.equal(activityDesignView(DESIGN, null).takesChanges, false);
    });
});
