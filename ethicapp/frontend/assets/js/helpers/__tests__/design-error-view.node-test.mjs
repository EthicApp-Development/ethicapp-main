// The server's errors about a design, placed on the editor's phases and items
// by key, falling back to their path (#1329, epic #1321).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    designErrorMessage,
    designErrorView,
    itemErrorsOf,
    phaseErrorsOf,
} from "../design-error-view.js";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const I1 = "33333333-3333-4333-8333-333333333333";
const I2 = "44444444-4444-4444-8444-444444444444";
const I3 = "55555555-5555-4555-8555-555555555555";

function document() {
    return {
        schemaVersion: "ethicapp-design/v2",
        title:         "",
        phases:        [
            { key: P1, items: [{ key: I1 }, { key: I2 }] },
            { key: P2, items: [{ key: I3 }] },
        ],
    };
}

describe("designErrorMessage (#1329)", () => {
    it("maps every completeness code the server sends", () => {
        const cases = [
            [{ code: "no-phases", path: "/phases" }, "error_no_phases_defined"],
            [{ code: "phase-without-items", path: "/phases/0/items" }, "error_no_items_defined"],
            [{ code: "empty-text", path: "/title" }, "design_error_empty_title"],
            [{ code: "empty-text", path: "/phases/0/instructions" }, "error_phase_instructions_required"],
            [{ code: "empty-text", path: "/phases/0/items/0/definition/q_text" },
                "edit_error_sd_missing_question_text"],
            [{ code: "empty-text", path: "/phases/0/items/0/definition/l_pole" },
                "edit_error_sd_missing_value_left_pole"],
            [{ code: "empty-text", path: "/phases/0/items/0/definition/r_pole" },
                "edit_error_sd_missing_value_right_pole"],
            [{ code: "empty-text", path: "/phases/0/items/0/definition/elements/1/name" },
                "design_error_empty_text"],
            [{ code: "grouping-algorithm-missing" }, "error_must_select_grouping_algorithm"],
            [{ code: "preserve-without-earlier-team-phase" }, "error_no_previous_grouping"],
            [{ code: "item-type-unavailable", type: "rankable-list" }, "design_error_item_type_unavailable"],
            [{ code: "minimum-length-without-justification" },
                "design_error_minimum_length_without_justification"],
            [{ code: "minimum-length-too-short", minimum: 5 }, "edit_error_sd_min_justification_length"],
            [{ code: "unique-key" }, "design_error_unique_key"],
            [{ code: "previous-phase-not-earlier" }, "design_error_previous_phase_not_earlier"],
            [{ code: "context-item-not-in-phase" }, "design_error_context_item_not_in_phase"],
            [{ code: "schema-violation" }, "design_error_other"],
            [{ code: "something-new" }, "design_error_other"],
            [undefined, "design_error_other"],
        ];
        for (const [error, key] of cases) {
            assert.equal(designErrorMessage(error).key, key, JSON.stringify(error));
        }
    });

    it("names the type and the limit of a phase over an item limit (#1397)", () => {
        assert.deepEqual(designErrorMessage({ code: "too-many-items-of-type", path: "/phases/0/items",
            type: "semantic-differential", limit: 3 }),
        { key: "design_error_too_many_semantic_differentials", params: { limit: 3 } });
        assert.deepEqual(designErrorMessage({ code: "too-many-items-of-type", type: "rankable-list", limit: 1 }),
            { key: "design_error_too_many_rankable_lists", params: { limit: 1 } });
        assert.deepEqual(designErrorMessage({ code: "too-many-items-of-type", type: "open-question", limit: 1 }),
            { key: "design_error_too_many_items_of_type", params: { limit: 1 } });
        assert.deepEqual(designErrorMessage({ code: "too-many-items-of-type", type: "semantic-differential" }).params,
            { limit: 3 }, "the shared limit when the error has none");
    });

    it("places a phase over an item limit on its phase (#1397)", () => {
        const view = designErrorView([{ code: "too-many-items-of-type", path: "/phases/1/items",
            type: "semantic-differential", limit: 3, phaseKey: P2 }], document());

        assert.deepEqual(phaseErrorsOf(view, { key: P2 }), [{
            code:   "too-many-items-of-type",
            key:    "design_error_too_many_semantic_differentials",
            params: { limit: 3 },
        }]);
        assert.deepEqual(view.list.map(error => [error.phaseNumber, error.itemNumber]), [[2, null]]);
    });

    it("passes the minimum of scales and lists, with the registry's defaults", () => {
        assert.deepEqual(designErrorMessage({ code: "too-few-points", minimum: 3 }),
            { key: "design_error_too_few_points", params: { minimum: 3 } });
        assert.deepEqual(designErrorMessage({ code: "too-few-points" }).params, { minimum: 2 });
        assert.deepEqual(designErrorMessage({ code: "too-few-elements" }),
            { key: "design_error_too_few_elements", params: { minimum: 2 } });
    });
});

describe("designErrorView (#1329)", () => {
    it("places errors on the item, then the phase, their keys name", () => {
        const view = designErrorView([
            { code: "empty-text", path: "/phases/0/instructions", phaseKey: P1 },
            { code: "empty-text", path: "/phases/0/items/1/definition/q_text", phaseKey: P1, itemKey: I2 },
            { code: "too-few-points", path: "/phases/1/items/0/definition/points", phaseKey: P2,
                itemKey: I3, minimum: 2 },
        ], document());

        assert.equal(view.count, 3);
        assert.deepEqual(view.design, []);
        assert.deepEqual(phaseErrorsOf(view, { key: P1 }).map(error => error.key),
            ["error_phase_instructions_required"]);
        assert.deepEqual(itemErrorsOf(view, { key: I2 }).map(error => error.key),
            ["edit_error_sd_missing_question_text"]);
        assert.deepEqual(itemErrorsOf(view, { key: I3 })[0].params, { minimum: 2 });
        assert.deepEqual(view.phases.map(phase => [phase.number, phase.errors.length,
            phase.items.map(item => item.number)]), [[1, 1, [2]], [2, 0, [1]]]);
    });

    it("follows phases and items that moved since the save", () => {
        const errors = [
            { code: "empty-text", path: "/phases/0/items/0/definition/q_text", phaseKey: P1, itemKey: I1 },
        ];
        const moved = document();
        moved.phases.reverse();
        moved.phases[1].items.reverse();

        const view = designErrorView(errors, moved);

        assert.deepEqual(view.phases.map(phase => [phase.key, phase.number]), [[P1, 2]]);
        assert.deepEqual(view.phases[0].items.map(item => [item.key, item.number]), [[I1, 2]]);
        assert.deepEqual(view.list.map(error => [error.phaseNumber, error.itemNumber]), [[2, 2]]);
    });

    it("drops errors about a phase or an item the design no longer has", () => {
        const view = designErrorView([
            { code: "empty-text", path: "/phases/0/instructions", phaseKey: "gone-phase" },
            { code: "empty-text", path: "/phases/0/items/0/definition/q_text", phaseKey: P1,
                itemKey: "gone-item" },
        ], document());

        assert.equal(view.count, 0);
        assert.deepEqual(view.phases, []);
    });

    it("falls back to the path when an error has no keys", () => {
        const view = designErrorView([
            { code: "schema-violation", path: "/phases/1/items/0/definition", phaseKey: null, itemKey: null },
            { code: "schema-violation", path: "/phases/0/mode" },
            { code: "schema-violation", path: "/phases/9/mode" },
            { code: "unsupported-schema-version", path: "/schemaVersion" },
        ], document());

        assert.equal(itemErrorsOf(view, { key: I3 }).length, 1);
        assert.equal(phaseErrorsOf(view, { key: P1 }).length, 1);
        assert.equal(view.design.length, 2, "a phase that is not there, and the root");
    });

    it("lists the design's errors, the title's apart", () => {
        const view = designErrorView([
            { code: "empty-text", path: "/title" },
            { code: "no-phases", path: "/phases" },
        ], { schemaVersion: "ethicapp-design/v2", title: "", phases: [] });

        assert.deepEqual(view.design.map(error => error.key),
            ["design_error_empty_title", "error_no_phases_defined"]);
        assert.deepEqual(view.title.map(error => error.key), ["design_error_empty_title"]);
        assert.deepEqual(view.list.map(error => [error.phaseNumber, error.itemNumber]),
            [[null, null], [null, null]]);
    });

    it("orders the flat list by design, phase and item", () => {
        const view = designErrorView([
            { code: "empty-text", path: "/phases/1/instructions", phaseKey: P2 },
            { code: "empty-text", path: "/phases/0/items/1/definition/q_text", phaseKey: P1, itemKey: I2 },
            { code: "no-phases", path: "/phases" },
            { code: "empty-text", path: "/phases/0/instructions", phaseKey: P1 },
        ], document());

        assert.deepEqual(view.list.map(error => [error.phaseNumber, error.itemNumber]),
            [[null, null], [1, null], [1, 2], [2, null]]);
    });

    it("has no errors without errors or a document, and returns the same empty lists", () => {
        for (const errors of [null, undefined, []]) {
            const view = designErrorView(errors, document());
            assert.equal(view.count, 0);
            assert.equal(phaseErrorsOf(view, { key: P1 }), phaseErrorsOf(view, { key: P2 }));
        }
        assert.equal(designErrorView([{ code: "no-phases", path: "/phases" }], null).design.length, 1);
        assert.deepEqual(itemErrorsOf(null, { key: I1 }), []);
    });
});
