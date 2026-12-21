// The design editor's pickers over keys (#1329, epic #1321): the questions a
// phase's AI agents receive, and the earlier phases whose responses a phase
// shows.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import contextItemsPickerComponent from "../context-items-picker.component.js";
import previousPhasesSelectorComponent from "../previous-phases-selector.component.js";

const A = "a6f1c2a0-5b3e-4f7a-9c8d-1e2f3a4b5c6d";
const B = "b6f1c2a0-5b3e-4f7a-9c8d-1e2f3a4b5c6d";

function item(key, qText) {
    return { key, type: "semantic-differential", definitionSchema: "semantic-differential/v1",
        definition: { q_text: qText, l_pole: "", r_pole: "", points: 7, just_required: false,
            justification_minimum_length_required: false, min_just_length: 0 } };
}

function picker(phase, readOnly = false) {
    const vm = new contextItemsPickerComponent.controller({ $id: 3 });
    vm.phase = phase;
    vm.readOnly = readOnly;
    vm.$doCheck();
    return vm;
}

describe("context-items-picker (#1329)", () => {
    it("lists the phase's questions, all selected by default", () => {
        const phase = { items: [item(A, "First"), item(B, "Second")],
            externalServices: { enabledServiceIds: ["svc"], configurations: {} } };

        const vm = picker(phase);

        assert.deepEqual(vm.choices.map(choice => [choice.number, choice.text]), [[1, "First"], [2, "Second"]]);
        assert.ok(vm.choices.every(choice => vm.isSelected(choice)));
    });

    it("stores the selected keys, and keeps the last one selected", () => {
        const phase = { items: [item(A, "First"), item(B, "Second")],
            externalServices: { enabledServiceIds: ["svc"], configurations: {} } };
        const vm = picker(phase);

        vm.toggle(vm.choices[0]);
        assert.deepEqual(phase.externalServices.contextItemKeys, [B]);
        assert.equal(vm.isLocked(vm.choices[1]), true);

        vm.toggle(vm.choices[1]);
        assert.deepEqual(phase.externalServices.contextItemKeys, [B], "the last one stays");

        vm.toggle(vm.choices[0]);
        assert.equal(Object.hasOwn(phase.externalServices, "contextItemKeys"), false, "every item again");
    });

    it("changes nothing on a locked design", () => {
        const phase = { items: [item(A, "First"), item(B, "Second")],
            externalServices: { enabledServiceIds: ["svc"], configurations: {} } };
        const vm = picker(phase, true);

        vm.toggle(vm.choices[0]);

        assert.equal(Object.hasOwn(phase.externalServices, "contextItemKeys"), false);
    });

    it("rebuilds its choices only when the questions or their texts change", () => {
        const phase = { items: [item(A, "First")], externalServices: {} };
        const vm = picker(phase);
        const choices = vm.choices;

        vm.$doCheck();
        assert.equal(vm.choices, choices);

        phase.items[0].definition.q_text = "Changed";
        vm.$doCheck();
        assert.notEqual(vm.choices, choices);
        assert.equal(vm.choices[0].text, "Changed");
    });
});

describe("previous-phases-selector (#1329)", () => {
    function selector(design, phaseIndex) {
        const vm = new previousPhasesSelectorComponent.controller({ $id: 5 });
        vm.design = design;
        vm.phaseIndex = phaseIndex;
        vm.phase = design.phases[phaseIndex];
        vm.$doCheck();
        return vm;
    }

    it("offers the earlier phases and stores their keys", () => {
        const design = { phases: [
            { key: A, prevPhasesResponse: [] },
            { key: B, prevPhasesResponse: [] },
            { key: "c", prevPhasesResponse: [] },
        ] };
        const vm = selector(design, 2);

        assert.deepEqual(vm.choices, [{ key: A, number: 1 }, { key: B, number: 2 }]);
        vm.toggle(vm.choices[1]);
        vm.toggle(vm.choices[0]);
        assert.deepEqual(design.phases[2].prevPhasesResponse, [A, B]);
        assert.equal(vm.isSelected(vm.choices[0]), true);
    });

    it("follows the phases when they move", () => {
        const design = { phases: [{ key: A, prevPhasesResponse: [] }, { key: B, prevPhasesResponse: [] }] };
        const vm = selector(design, 1);
        const choices = vm.choices;

        vm.$doCheck();
        assert.equal(vm.choices, choices, "unchanged phases keep the same choices");

        design.phases.reverse();
        vm.phase = design.phases[1];
        vm.$doCheck();
        assert.deepEqual(vm.choices, [{ key: B, number: 1 }]);
    });

    it("offers nothing to the first phase", () => {
        assert.deepEqual(selector({ phases: [{ key: A, prevPhasesResponse: [] }] }, 0).choices, []);
    });
});
