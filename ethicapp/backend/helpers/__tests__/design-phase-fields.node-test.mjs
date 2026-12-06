import assert from "node:assert/strict";
import test from "node:test";
import {
    INVALID_PHASE_FIELDS_CODE,
    invalidPhaseFields,
    isValidGroupingAlgorithm,
    isValidPhaseMode,
    phaseFieldsRefusal,
} from "../design-phase-fields.js";

test("isValidPhaseMode: individual, team or absent", () => {
    for (const mode of ["individual", "team", undefined, null]) {
        assert.equal(isValidPhaseMode(mode), true, JSON.stringify(mode));
    }
    for (const mode of ["", "Team", "plenary", "{{ 1 + 1 }}", 1, true, ["team"], { mode: "team" }]) {
        assert.equal(isValidPhaseMode(mode), false, JSON.stringify(mode));
    }
});

test("isValidGroupingAlgorithm: a known algorithm or absent", () => {
    for (const algorithm of ["random", "preserve", undefined, null]) {
        assert.equal(isValidGroupingAlgorithm(algorithm), true, JSON.stringify(algorithm));
    }
    for (const algorithm of ["", "Random", "by_score", "{{ 1 + 1 }}", "constructor", "toString", 1, ["random"]]) {
        assert.equal(isValidGroupingAlgorithm(algorithm), false, JSON.stringify(algorithm));
    }
});

test("invalidPhaseFields lists each invalid field with its phase", () => {
    const design = {
        phases: [
            { mode: "individual", grouping_algorithm: null },
            { mode: "plenary", grouping_algorithm: "random" },
            { mode: "team", grouping_algorithm: "by_score" },
            { mode: 3, grouping_algorithm: 4 },
            null,
        ],
    };

    assert.deepEqual(invalidPhaseFields(design), [
        { phaseIndex: 1, field: "mode" },
        { phaseIndex: 2, field: "grouping_algorithm" },
        { phaseIndex: 3, field: "mode" },
        { phaseIndex: 3, field: "grouping_algorithm" },
    ]);
});

test("invalidPhaseFields accepts a design without phases", () => {
    for (const design of [undefined, null, {}, { phases: null }, { phases: "x" }, { phases: [] }]) {
        assert.deepEqual(invalidPhaseFields(design), [], JSON.stringify(design));
    }
});

test("phaseFieldsRefusal answers 400 with the code and the errors, or null", () => {
    assert.equal(phaseFieldsRefusal({ phases: [{ mode: "team", grouping_algorithm: "preserve" }] }), null);

    const refusal = phaseFieldsRefusal({ phases: [{ mode: "plenary" }] });
    assert.equal(refusal.status, 400);
    assert.equal(refusal.body.status, "err");
    assert.equal(refusal.body.code, INVALID_PHASE_FIELDS_CODE);
    assert.deepEqual(refusal.body.errors, [{ phaseIndex: 0, field: "mode" }]);
});
