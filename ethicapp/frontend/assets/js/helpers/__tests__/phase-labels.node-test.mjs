import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { groupingAlgorithmLabelKey, phaseModeLabelKey } from "../phase-labels.js";

describe("phase label keys", () => {
    it("gives the key of a known phase mode", () => {
        assert.equal(phaseModeLabelKey("individual"), "individual");
        assert.equal(phaseModeLabelKey("team"), "team");
    });

    it("gives the key of a known grouping algorithm", () => {
        assert.equal(groupingAlgorithmLabelKey("random"), "random");
        assert.equal(groupingAlgorithmLabelKey("preserve"), "preserve");
    });

    it("gives no key for anything else", () => {
        const others = [undefined, null, "", "Team", "plenary", "{{ 1 + 1 }}", "constructor", "toString", 1, ["team"], {}];
        for (const value of others) {
            assert.equal(phaseModeLabelKey(value), null, JSON.stringify(value));
            assert.equal(groupingAlgorithmLabelKey(value), null, JSON.stringify(value));
        }
    });
});
