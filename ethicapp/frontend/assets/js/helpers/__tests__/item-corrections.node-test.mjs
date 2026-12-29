// What the dashboard may correct and which request a correction takes (epic
// #1414, #1423): the text/structural split mirrors the item type registry's
// correction rules (backend/services/item-types/semantic-differential.js).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    CORRECTION_ACTIONS,
    ITEM_CORRECTION_RULES,
    PHASE_STATUS,
    activityTakesCorrections,
    changedDefinitionFields,
    classifyDefinitionChange,
    correctionPlan,
    correctionRules,
    isCorrectableType,
    itemsWithDefinition,
    normalizeJustification,
    phaseCorrectionStatus,
    sameValue,
    structureEditable,
    textEditorKind,
} from "../item-corrections.js";
import {
    SEMANTIC_DIFFERENTIAL_CORRECTIONS,
} from "../../../../../backend/services/item-types/semantic-differential.js";

const SD = "semantic-differential";
const DEFINITION = Object.freeze({
    q_text:                                "Is it fair?",
    l_pole:                                "No",
    r_pole:                                "Yes",
    points:                                7,
    just_required:                         true,
    justification_minimum_length_required: true,
    min_just_length:                       5,
});

describe("correction rules", () => {
    it("mirror the server registry's rules for semantic differential", () => {
        assert.deepEqual([...ITEM_CORRECTION_RULES[SD].textFields],
            [...SEMANTIC_DIFFERENTIAL_CORRECTIONS.textFields]);
        assert.deepEqual({ ...ITEM_CORRECTION_RULES[SD].defaults },
            { ...SEMANTIC_DIFFERENTIAL_CORRECTIONS.defaults });
    });

    it("know only the types the dashboard can correct", () => {
        assert.equal(isCorrectableType(SD), true);
        for (const type of ["rankable-list", "", null, "toString"]) {
            assert.equal(correctionRules(type), null, String(type));
            assert.equal(isCorrectableType(type), false);
        }
    });

    it("compare values as JSON stores them", () => {
        assert.equal(sameValue({ a: 1, b: undefined }, { a: 1 }), true);
        assert.equal(sameValue({ a: [1, 2] }, { a: [2, 1] }), false);
        assert.equal(sameValue({ b: 2, a: 1 }, { a: 1, b: 2 }), true);
        assert.deepEqual(changedDefinitionFields({ a: 1, t: undefined }, { a: 1, t: "x" },
            { t: "x" }), []);
    });
});

describe("classifyDefinitionChange", () => {
    it("splits text fields from structural ones", () => {
        assert.deepEqual(classifyDefinitionChange(SD, DEFINITION, { ...DEFINITION }),
            { kind: "none", changedFields: [], textFields: [], structuralFields: [] });
        assert.deepEqual(classifyDefinitionChange(SD, DEFINITION,
            { ...DEFINITION, q_text: "Is it just?", r_pole: "Sí" }), {
            kind:             "text",
            changedFields:    ["q_text", "r_pole"],
            textFields:       ["q_text", "r_pole"],
            structuralFields: [],
        });
        const mixed = classifyDefinitionChange(SD, DEFINITION,
            { ...DEFINITION, q_text: "Other", points: 5 });
        assert.equal(mixed.kind, "structural");
        assert.deepEqual(mixed.structuralFields, ["points"]);
        assert.deepEqual(mixed.textFields, ["q_text"]);
    });

    it("treats the justification rules and the content type as structural (decision 3)", () => {
        for (const change of [
            { just_required: false },
            { justification_minimum_length_required: false },
            { min_just_length: 8 },
            { q_text_content_type: "text/markdown" },
        ]) {
            assert.equal(classifyDefinitionChange(SD, DEFINITION, { ...DEFINITION, ...change }).kind,
                "structural", JSON.stringify(change));
        }
    });

    it("takes a missing content type as text/plain", () => {
        assert.equal(classifyDefinitionChange(SD, DEFINITION,
            { ...DEFINITION, q_text_content_type: "text/plain" }).kind, "none");
    });

    it("makes any change of a type without rules structural", () => {
        assert.equal(classifyDefinitionChange("rankable-list", { q_text: "a" }, { q_text: "b" }).kind,
            "structural");
    });
});

describe("phases and plans", () => {
    const descriptor = { status: "in_progress", currentPhase: { id: 41, number: 2 } };

    it("places each design phase against the phase in progress", () => {
        assert.equal(phaseCorrectionStatus(1, descriptor), PHASE_STATUS.FINISHED);
        assert.equal(phaseCorrectionStatus(2, descriptor), PHASE_STATUS.CURRENT);
        assert.equal(phaseCorrectionStatus(3, descriptor), PHASE_STATUS.PENDING);
        assert.equal(phaseCorrectionStatus(1, { currentPhase: null }), PHASE_STATUS.PENDING,
            "before the first phase every phase is pending");
        const finished = { ...descriptor, status: "finished" };
        assert.equal(phaseCorrectionStatus(2, finished), PHASE_STATUS.FINISHED,
            "a finished activity has no phase in progress");
        assert.equal(phaseCorrectionStatus(3, finished), PHASE_STATUS.PENDING);
        assert.equal(structureEditable(PHASE_STATUS.FINISHED), false);
        assert.equal(structureEditable(PHASE_STATUS.CURRENT), true);
        assert.equal(structureEditable(PHASE_STATUS.PENDING), true);
    });

    it("takes no correction once the activity is finished or archived", () => {
        assert.equal(activityTakesCorrections(descriptor), true);
        assert.equal(activityTakesCorrections({ ...descriptor, status: "finished" }), false);
        assert.equal(activityTakesCorrections({ ...descriptor, archived: true }), false);
        assert.equal(activityTakesCorrections(null), false);
    });

    it("picks the request of each correction", () => {
        const plan = (phaseStatus, kind) => correctionPlan({ phaseStatus, kind });
        assert.deepEqual(plan("current", "text"),
            { action: CORRECTION_ACTIONS.TEXT_INSTANCE, restart: false });
        assert.deepEqual(plan("finished", "text"),
            { action: CORRECTION_ACTIONS.TEXT_INSTANCE, restart: false });
        assert.deepEqual(plan("pending", "text"),
            { action: CORRECTION_ACTIONS.TEXT_SNAPSHOT, restart: false });
        assert.deepEqual(plan("current", "structural"),
            { action: CORRECTION_ACTIONS.STRUCTURAL, restart: true });
        assert.deepEqual(plan("pending", "structural"),
            { action: CORRECTION_ACTIONS.STRUCTURAL, restart: false });
        assert.deepEqual(plan("finished", "structural"),
            { action: CORRECTION_ACTIONS.REFUSED, restart: false });
        assert.deepEqual(plan("current", "none"), { action: CORRECTION_ACTIONS.NONE, restart: false });
    });

    it("keeps a plain text plain, so a text correction keeps its content type", () => {
        assert.equal(textEditorKind("text/markdown"), "markdown");
        for (const type of ["text/plain", undefined, null, "text/html"]) {
            assert.equal(textEditorKind(type), "plain");
        }
    });

    it("replaces one item's definition in a copy of the phase's items", () => {
        const items = [
            { key: "a", type: SD, definitionSchema: "semantic-differential/v1", definition: DEFINITION },
            { key: "b", type: SD, definitionSchema: "semantic-differential/v1", definition: DEFINITION },
        ];
        const corrected = itemsWithDefinition(items, "b", { ...DEFINITION, points: 5 });
        assert.equal(corrected[1].definition.points, 5);
        assert.equal(corrected[0].definition.points, 7);
        assert.notEqual(corrected[0], items[0]);
        assert.equal(items[1].definition.points, 7, "the snapshot's items are not touched");
        assert.deepEqual(itemsWithDefinition(null, "a", {}), []);
    });
});

describe("a semantic differential's justification settings", () => {
    it("drop the minimum length without a justification", () => {
        assert.deepEqual(normalizeJustification({ points: 7, just_required: false,
            justification_minimum_length_required: true, min_just_length: 20 }),
        { points: 7, just_required: false, justification_minimum_length_required: false,
            min_just_length: 0 });
    });

    it("start a minimum that is turned on at five words, and keep a longer one", () => {
        assert.equal(normalizeJustification({ just_required: true,
            justification_minimum_length_required: true, min_just_length: 0 }).min_just_length, 5);
        assert.equal(normalizeJustification({ just_required: true,
            justification_minimum_length_required: true, min_just_length: 12 }).min_just_length, 12);
        assert.equal(normalizeJustification({ just_required: true,
            justification_minimum_length_required: false, min_just_length: 12 }).min_just_length, 0);
    });

    it("return a copy", () => {
        const definition = { just_required: false, min_just_length: 3 };
        normalizeJustification(definition);
        assert.equal(definition.min_just_length, 3);
    });
});
