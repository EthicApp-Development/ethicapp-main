import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { groupingAlgorithmLabelKey, phaseModeLabelKey } from "../phase-labels.js";

const FRAGMENTS = new URL("../../../static/views/teacher/fragments/", import.meta.url);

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

    it("is what the phase descriptions translate, never the stored value", () => {
        const templates = [
            "ranking-phase-description.template.html",
            "sd-phase-description.template.html",
            "phase-context-features.template.html",
        ];
        for (const name of templates) {
            const source = readFileSync(new URL(name, FRAGMENTS), "utf8");

            assert.doesNotMatch(source, /ctrl\.phaseMode\s*\|\s*translate/u, name);
            assert.doesNotMatch(source, /grouping_algorithm\s*\|\s*translate/u, name);
            assert.match(source, /ctrl\.groupingAlgorithmLabelKey\s*\|\s*translate/u, name);
        }
    });
});
