// The phases whose group responses a participant may read from a phase
// (epic #1364, wave 3 review): the client's phase numbers intersected with
// the phase's `stages.prev_ans`, never the phase itself or a later one. A
// fake query replaces the database.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    PHASE_PREVIOUS_ANSWERS_SQL,
    allowedPreviousPhaseNumbers,
    loadAllowedPreviousPhaseNumbers,
    storedPreviousPhaseNumbers,
} from "../previous-responses-scope.js";
import { previousPhaseNumbers } from "../phase-start-helper.js";

describe("storedPreviousPhaseNumbers", () => {
    it("reads phase start's JSON numbers and the v1 dashboard's values", () => {
        assert.deepEqual(storedPreviousPhaseNumbers("[1,3]"), [1, 3]);
        assert.deepEqual(storedPreviousPhaseNumbers("[\"2\", 1, 2]"), [2, 1]);
        assert.deepEqual(storedPreviousPhaseNumbers("1, 2"), [1, 2]);
        assert.deepEqual(storedPreviousPhaseNumbers("2"), [2]);
    });

    it("gives none for NULL, an empty list and values that are not phase numbers", () => {
        for (const value of [null, undefined, "", "[]", "null", "{\"a\":1}", "[0,-1,1.5]", "[\"key-a\"]", 3]) {
            assert.deepEqual(storedPreviousPhaseNumbers(value), [], JSON.stringify(value));
        }
    });

    it("reads back what phase start stores", () => {
        const phases = [{ key: "a" }, { key: "b" }, { key: "c", prevPhasesResponse: ["a", "b"] }];
        assert.deepEqual(storedPreviousPhaseNumbers(JSON.stringify(previousPhaseNumbers(phases, 2))),
            [1, 2]);
    });
});

describe("allowedPreviousPhaseNumbers", () => {
    it("keeps the requested numbers the phase shows, in the requested order", () => {
        assert.deepEqual(allowedPreviousPhaseNumbers([2, 1], { number: 3, prev_ans: "[1,2]" }), [2, 1]);
        assert.deepEqual(allowedPreviousPhaseNumbers([1, 2], { number: "3", prev_ans: "[2]" }), [2]);
    });

    it("never gives the phase itself or a later one, even when prev_ans names it", () => {
        assert.deepEqual(allowedPreviousPhaseNumbers([2], { number: 2, prev_ans: "[1]" }), []);
        assert.deepEqual(allowedPreviousPhaseNumbers([1, 2, 3], { number: 2, prev_ans: "[1,2,3]" }), [1]);
    });

    it("gives none for a phase without previous phases or an unknown phase", () => {
        assert.deepEqual(allowedPreviousPhaseNumbers([1], { number: 2, prev_ans: null }), []);
        assert.deepEqual(allowedPreviousPhaseNumbers([1], { number: 2, prev_ans: "[]" }), []);
        assert.deepEqual(allowedPreviousPhaseNumbers([1], null), []);
        assert.deepEqual(allowedPreviousPhaseNumbers(null, { number: 2, prev_ans: "[1]" }), []);
    });
});

describe("loadAllowedPreviousPhaseNumbers", () => {
    it("reads the phase's number and prev_ans", async () => {
        const calls = [];
        const query = async ({ sql, sqlParams }) => {
            calls.push({ sql, sqlParams });
            return [{ number: 3, prev_ans: "[1]" }];
        };

        assert.deepEqual(await loadAllowedPreviousPhaseNumbers(42, [1, 2, 3], { query }), [1]);
        assert.deepEqual(calls, [{ sql: PHASE_PREVIOUS_ANSWERS_SQL, sqlParams: [42] }]);
        assert.match(PHASE_PREVIOUS_ANSWERS_SQL, /SELECT number, prev_ans\s+FROM stages\s+WHERE id = \$1/u);
    });

    it("gives none for an unknown phase", async () => {
        assert.deepEqual(await loadAllowedPreviousPhaseNumbers(42, [1], { query: async () => [] }), []);
    });
});
