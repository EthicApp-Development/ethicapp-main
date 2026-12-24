// The phase description follows its inputs (epic #1414, #1423): the
// activity dashboard's "This phase" card passes the activity's design
// snapshot, which a correction or a restart replaces, and the card shows the
// corrected questions without a reload.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { phaseDescriptionDirective } from "../phase-description.directive.js";

const question = (text, points) => ({
    key: `k-${text}`, type: "semantic-differential", definitionSchema: "semantic-differential/v1",
    definition: { q_text: text, l_pole: "No", r_pole: "Yes", points, just_required: false,
        justification_minimum_length_required: false, min_just_length: 0 },
});
const design = (text, points) => ({
    schemaVersion: "ethicapp-design/v2",
    phases:        [{ key: "p1", mode: "individual", instructions: "Read", items: [question(text, points)] }],
});

function createDescription(bindings) {
    const directive = phaseDescriptionDirective();
    const ctrl = Object.assign({}, bindings);
    directive.controller.call(ctrl, { $applyAsync: fn => fn() });
    return ctrl;
}

describe("phaseDescription", () => {
    it("works out the questions again when the design is replaced", () => {
        const ctrl = createDescription({ phaseNumber: 1, designObject: design("Is it fair?", 4) });
        ctrl.$onInit();
        assert.deepEqual(ctrl.phaseQuestions.map(row => [row.text, row.range]), [["Is it fair?", 4]]);

        ctrl.designObject = design("Is it just?", 5);
        ctrl.$onChanges({ designObject: { isFirstChange: () => false } });
        assert.deepEqual(ctrl.phaseQuestions.map(row => [row.text, row.range]), [["Is it just?", 5]]);
        assert.equal(ctrl.phaseDetails, ctrl.designObject.phases[0]);
    });

    it("leaves the first change to $onInit and ignores other bindings", () => {
        const ctrl = createDescription({ phaseNumber: 1, designObject: design("A", 4) });
        ctrl.$onChanges({ designObject: { isFirstChange: () => true }, expanded: { isFirstChange: () => false } });
        assert.equal(ctrl.phaseQuestions, undefined);
    });
});
