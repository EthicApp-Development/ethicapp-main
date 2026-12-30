// How the design editors edit a semantic differential definition (#1329,
// #1558): the AngularJS sd-item-editor and the React design editor share
// these.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    SD_SCALE_POINTS,
    addScaleTick,
    isBlankText,
    isMinimumLengthTooShort,
    normalizeJustificationSettings,
    removeScaleTick,
    scaleOptions,
} from "../sd-item-definition.js";

describe("semantic differential definition edits (#1558)", () => {
    it("lists the scale's values, and none for a value that is not an integer", () => {
        assert.deepEqual(scaleOptions(3), [1, 2, 3]);
        assert.deepEqual(scaleOptions(undefined), []);
        assert.deepEqual(scaleOptions(2.5), []);
    });

    it("moves the scale one point at a time between 2 and 10", () => {
        assert.deepEqual(SD_SCALE_POINTS, { MIN: 2, MAX: 10 });
        assert.equal(addScaleTick(7), 8);
        assert.equal(addScaleTick(10), 10);
        assert.equal(addScaleTick(12), 10);
        assert.equal(removeScaleTick(7), 6);
        assert.equal(removeScaleTick(2), 2);
        assert.equal(removeScaleTick(0), 2);
    });

    it("marks missing and whitespace-only texts", () => {
        assert.equal(isBlankText(""), true);
        assert.equal(isBlankText("  "), true);
        assert.equal(isBlankText(undefined), true);
        assert.equal(isBlankText(" a "), false);
    });

    it("marks a required minimum length under five words, only with justification", () => {
        const on = { just_required: true, justification_minimum_length_required: true };
        assert.equal(isMinimumLengthTooShort({ ...on, min_just_length: 4 }), true);
        assert.equal(isMinimumLengthTooShort({ ...on, min_just_length: 0 }), true);
        assert.equal(isMinimumLengthTooShort({ ...on, min_just_length: undefined }), true);
        assert.equal(isMinimumLengthTooShort({ ...on, min_just_length: 5 }), false);
        assert.equal(isMinimumLengthTooShort({ ...on, just_required: false, min_just_length: 0 }), false);
        assert.equal(isMinimumLengthTooShort({ ...on, justification_minimum_length_required: false }), false);
    });

    it("drops the minimum length when justification is turned off", () => {
        const definition = { q_text: "Q", just_required: false, justification_minimum_length_required: true, min_just_length: 8 };
        assert.deepEqual(normalizeJustificationSettings(definition),
            { q_text: "Q", just_required: false, justification_minimum_length_required: false, min_just_length: 0 });
        assert.equal(definition.min_just_length, 8, "returns a copy");
    });

    it("keeps a whole minimum length that is on, 0 included, and sets five words for an invalid one", () => {
        const on = { just_required: true, justification_minimum_length_required: true };
        assert.equal(normalizeJustificationSettings({ ...on, min_just_length: 0 }).min_just_length, 0);
        assert.equal(normalizeJustificationSettings({ ...on, min_just_length: 12 }).min_just_length, 12);
        assert.equal(normalizeJustificationSettings({ ...on, min_just_length: undefined }).min_just_length, 5);
        assert.equal(normalizeJustificationSettings({ ...on, min_just_length: null }).min_just_length, 5);
    });

    it("sets the minimum length to 0 when it is off", () => {
        const definition = { just_required: true, justification_minimum_length_required: false, min_just_length: 9 };
        assert.equal(normalizeJustificationSettings(definition).min_just_length, 0);
    });
});
