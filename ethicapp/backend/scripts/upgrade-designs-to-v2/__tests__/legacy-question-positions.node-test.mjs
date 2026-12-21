// The v1 positions of a design's questions mapped to the items the upgrade
// made of them (#1350, decision G): 1-based phase and question numbers as the
// v1 unit builder counted them, empty questions included, through phases and
// questions the upgrade drops.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { upgradeDesignV1ToV2 } from "../../../services/design-upgrade/upgrade-design-v1-to-v2.js";
import {
    isLegacyUnitId,
    legacyQuestionPositions,
    legacyUnitId,
} from "../legacy-question-positions.js";

const question = text => ({
    q_text:     text,
    ans_format: { l_pole: "Left", r_pole: "Right", values: 5, just_required: false },
});

const phase = questions => ({
    mode:               "individual",
    instructions:       "Answer.",
    prevPhasesResponse: [],
    questions,
});

describe("isLegacyUnitId", () => {
    it("accepts p<n>-q<m> with positive numbers only", () => {
        assert.equal(legacyUnitId(2, 13), "p2-q13");
        for (const id of ["p1-q1", "p2-q13", "p10-q2"]) {
            assert.equal(isLegacyUnitId(id), true, id);
        }
        for (const id of ["p0-q1", "p1-q0", "p01-q1", "P1-Q1", "p1-q1 ", "x", null, 7,
            "20000000-0000-4000-8000-000001000001"]) {
            assert.equal(isLegacyUnitId(id), false, String(id));
        }
    });
});

describe("legacyQuestionPositions", () => {
    it("maps each v1 position to the item the upgrade made of it", () => {
        const v1 = {
            type:   "semantic_differential",
            phases: [
                phase([question("First"), question(""), question("Third")]),
                phase([question("Fourth")]),
            ],
        };
        const { document: v2 } = upgradeDesignV1ToV2(v1);

        const positions = legacyQuestionPositions(v1, v2);

        assert.deepEqual([...positions.keys()], ["p1-q1", "p1-q2", "p1-q3", "p2-q1"]);
        assert.equal(positions.get("p1-q1").item, v2.phases[0].items[0]);
        assert.equal(positions.get("p1-q3").item, v2.phases[0].items[2]);
        assert.equal(positions.get("p1-q3").item.definition.q_text, "Third");
        assert.equal(positions.get("p2-q1").phaseKey, v2.phases[1].key);
        assert.equal(positions.get("p2-q1").item.definition.q_text, "Fourth");
    });

    it("follows the phases and questions the upgrade drops", () => {
        const v1 = {
            type:   "semantic_differential",
            phases: [
                null,
                phase(["not a question", question("Second"), 3, question("Fourth")]),
                "not a phase",
                phase([question("Fifth")]),
            ],
        };
        const { document: v2 } = upgradeDesignV1ToV2(v1);
        assert.equal(v2.phases.length, 2);

        const positions = legacyQuestionPositions(v1, v2);

        assert.deepEqual([...positions.keys()], ["p2-q2", "p2-q4", "p4-q1"]);
        assert.equal(positions.get("p2-q2").item.definition.q_text, "Second");
        assert.equal(positions.get("p2-q4").item.definition.q_text, "Fourth");
        assert.equal(positions.get("p2-q4").phaseKey, v2.phases[0].key);
        assert.equal(positions.get("p4-q1").item.definition.q_text, "Fifth");
        assert.equal(positions.get("p4-q1").phaseKey, v2.phases[1].key);
    });

    it("has no position for a design that was not a semantic differential", () => {
        const ranking = {
            type:   "ranking",
            phases: [{ ...phase([]), roles: [{ name: "A" }, { name: "B" }] }],
        };
        assert.equal(legacyQuestionPositions(ranking, upgradeDesignV1ToV2(ranking).document).size, 0);

        const untyped = { phases: [phase([question("Only")])] };
        assert.equal(legacyQuestionPositions(untyped, upgradeDesignV1ToV2(untyped).document).size, 0);
        assert.equal(legacyQuestionPositions(null, {}).size, 0);
        assert.equal(legacyQuestionPositions({ type: "semantic_differential", phases: [] }, null).size, 0);
    });
});
