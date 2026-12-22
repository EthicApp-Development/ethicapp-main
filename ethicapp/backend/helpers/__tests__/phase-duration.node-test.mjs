import assert from "node:assert/strict";
import test from "node:test";
import { isValidPhaseDuration } from "../phase-duration.js";

test("isValidPhaseDuration: whole minutes from 1 to 180", () => {
    for (const minutes of [1, 10, 45, 180]) {
        assert.equal(isValidPhaseDuration(minutes), true, String(minutes));
    }
    for (const minutes of [0, -5, 181, 2.5, "10", null, undefined, NaN, Infinity, true, [10]]) {
        assert.equal(isValidPhaseDuration(minutes), false, JSON.stringify(minutes));
    }
});
