// The phase description over v2 and v1 documents (#1329): the design view
// page renders v2 items; the activity dashboard may still pass v1.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    phaseDescriptionType,
    phaseQuestions,
    previousPhaseNumbers,
    unavailableItemCount,
} from "../phase-description-view.js";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";

const V2 = Object.freeze({
    schemaVersion: "ethicapp-design/v2",
    title:         "Design",
    phases:        [
        { key: P1, prevPhasesResponse: [], items: [{
            key:              "44444444-4444-4444-8444-444444444444",
            type:             "semantic-differential",
            definitionSchema: "semantic-differential/v1",
            definition:       { q_text: "Should Ana report?", q_text_content_type: "text/markdown",
                l_pole: "Yes", r_pole: "No", points: 5, just_required: true,
                justification_minimum_length_required: true, min_just_length: 10 },
        }, {
            key:              "55555555-5555-4555-8555-555555555555",
            type:             "rankable-list",
            definitionSchema: "rankable-list/v1",
            definition:       { elements: [] },
        }] },
        { key: P2, prevPhasesResponse: [], items: [] },
        { key: P3, prevPhasesResponse: [P2, P1, "66666666-6666-4666-8666-666666666666"], items: [] },
    ],
});

describe("phase description view (#1329)", () => {
    it("describes a v2 phase's semantic differential items as questions", () => {
        assert.equal(phaseDescriptionType(V2), "semantic_differential");
        assert.deepEqual(phaseQuestions(V2, V2.phases[0]), [{
            text:                   "Should Ana report?",
            contentType:            "text/markdown",
            leftPole:               "Yes",
            rightPole:              "No",
            range:                  5,
            justificationRequired:  true,
            minJustificationLength: 10,
        }]);
        assert.equal(unavailableItemCount(V2, V2.phases[0]), 1);
        assert.deepEqual(phaseQuestions(V2, V2.phases[1]), []);
    });

    it("numbers a v2 phase's previous phases from their keys", () => {
        assert.deepEqual(previousPhaseNumbers(V2, V2.phases[2]), [2, 1]);
        assert.deepEqual(previousPhaseNumbers(V2, V2.phases[0]), []);
    });

    it("still describes a v1 phase", () => {
        const v1 = {
            type:   "semantic_differential",
            phases: [{ prevPhasesResponse: [1], questions: [{
                q_text:     "Fair?",
                ans_format: { l_pole: "No", r_pole: "Yes", values: 7, just_required: false, min_just_length: 0 },
            }] }],
        };

        assert.equal(phaseDescriptionType(v1), "semantic_differential");
        assert.deepEqual(phaseQuestions(v1, v1.phases[0]), [{
            text:                   "Fair?",
            contentType:            undefined,
            leftPole:               "No",
            rightPole:              "Yes",
            range:                  7,
            justificationRequired:  false,
            minJustificationLength: 0,
        }]);
        assert.deepEqual(previousPhaseNumbers(v1, v1.phases[0]), [1]);
        assert.equal(unavailableItemCount(v1, v1.phases[0]), 0);
        assert.equal(phaseDescriptionType({ type: "ranking" }), "ranking");
        assert.equal(phaseDescriptionType(null), undefined);
    });
});
