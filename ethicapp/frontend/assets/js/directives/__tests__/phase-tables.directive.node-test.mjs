// The dashboard's phase tables work per item, not per design type (#1378,
// epic #1364): one template per phase mode, columns from `phaseData.items`,
// a translated note for an item type the dashboard cannot show, and a detail
// for every row.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
    GROUP_RESULTS_TABLE_TEMPLATE,
    groupPhaseTableDirective,
} from "../group-phase-table.directive.js";
import {
    INDIVIDUAL_RESULTS_TABLE_TEMPLATE,
    individualPhaseTableDirective,
} from "../individual-phase-table.directive.js";
import { phaseStateDirective } from "../phase-state.directive.js";

const readAsset = path => readFileSync(new URL(path, import.meta.url), "utf8");
const fragment = url => readAsset(`../../../static/views/teacher/fragments/${url.split("/").at(-1)}`);

function controllerOf(directive, bindings) {
    const vm = {};
    directive.controller.call(vm);
    return Object.assign(vm, bindings);
}

describe("phase tables (#1378)", () => {
    it("take no design type", () => {
        for (const directive of [groupPhaseTableDirective(), individualPhaseTableDirective(),
            phaseStateDirective()]) {
            assert.equal("designType" in directive.scope, false);
            assert.equal("questionTexts" in directive.scope, false);
        }
        assert.doesNotMatch(fragment("phase-state.template.html"), /design-type|question-texts/u);
        assert.doesNotMatch(readAsset("../../../static/views/teacher/activity.view.html"),
            /design-type=|question-texts=/u);
    });

    it("show one column per item, and a note for an item type that is not available", () => {
        for (const url of [INDIVIDUAL_RESULTS_TABLE_TEMPLATE, GROUP_RESULTS_TABLE_TEMPLATE]) {
            const template = fragment(url);
            assert.match(template, /ng-repeat="item in \w+\.phaseData\.items track by item\.number"/u);
            assert.match(template, /'dashboard_item_type_unavailable_short'/u);
            assert.doesNotMatch(template, /descriptor\.questions|questionTexts/u);
        }
        assert.doesNotMatch(fragment(GROUP_RESULTS_TABLE_TEMPLATE), /chatR/u,
            "a group has one chat in the phase, not one per item");
    });

    it("open the detail of any row", () => {
        const selected = [];
        const phaseData = { descriptor: { id: 41 }, items: [], state: [{ userId: 1 }] };
        const group = controllerOf(groupPhaseTableDirective(), {
            phaseData,
            onSelectResponse: locals => selected.push(["response", locals.response.userId]),
            onSelectGroup:    locals => selected.push(["group", locals.group.groupId]),
        });
        group.onRowClick({ userId: 1 });
        group.onRowClick({ groupStatistics: true, groupId: 7 });

        const individual = controllerOf(individualPhaseTableDirective(), {
            phaseData,
            onSelectResponse: locals => selected.push(["individual", locals.response.userId]),
        });
        individual.$onInit();
        individual.onResponseRowClick({ userId: 1 });

        assert.deepEqual(selected, [["response", 1], ["group", 7], ["individual", 1]]);
        assert.deepEqual(individual.sortedResponses, phaseData.state);
        assert.notEqual(individual.sortedResponses, phaseData.state, "a copy");
    });
});
