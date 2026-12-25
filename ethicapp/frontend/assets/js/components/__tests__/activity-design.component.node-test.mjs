// The dashboard's Design tab (#1444, epic #1414): the phases built from the
// descriptor, the dialogs each action opens with the contexts of before,
// the refresh after a change from this dashboard or another one, and the
// collapsed history of changes.
/* global setImmediate */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import activityDesignComponent from "../activity-design.component.js";

const ActivityDesignController = activityDesignComponent.controller.at(-1);
const SD = "semantic-differential";
const DEFINITION = { q_text: "Q?", l_pole: "L", r_pole: "R", points: 5, just_required: false,
    justification_minimum_length_required: false, min_just_length: 0 };
const snapshotItem = key => ({ key, type: SD, definitionSchema: "semantic-differential/v1",
    definition: DEFINITION });
const DESIGN = { phases: [
    { key: "p1", mode: "individual", instructions: "One", items: [snapshotItem("a")] },
    { key: "p2", mode: "team", instructions: "Two", items: [snapshotItem("b")] },
    { key: "p3", mode: "individual", instructions: "Three", items: [snapshotItem("c")] },
] };
const instance = (id, key, revision = 1) => ({ itemInstanceId: id, itemKey: key, itemType: SD, position: 0,
    definitionSchema: "semantic-differential/v1", definition: DEFINITION, revision });
const descriptor = (overrides = {}) => ({
    status:       "in_progress",
    design:       DESIGN,
    currentPhase: { id: 41, number: 2 },
    phases:       [{ id: 40, number: 1, items: [instance(100, "a", 2)] },
        { id: 41, number: 2, items: [instance(101, "b")] }],
    ...overrides,
});
const HISTORY = { ok: true, data: { items: [{ itemInstanceId: 100, phaseId: 40, phaseNumber: 1,
    itemKey: "a", revision: 2, correctedAt: "2026-12-24T10:00:00Z", reason: null, superseded: false }],
restarts: [] } };
const settle = () => new Promise(resolve => setImmediate(resolve));
const TEMPLATE = readFileSync(new URL(
    "../../../static/views/teacher/fragments/activity-design.template.html", import.meta.url), "utf8");

function createTab({ history = HISTORY, dialogResult = null, bindings = {}, language = "en_US" } = {}) {
    const calls = { history: 0, opened: [], changed: [], impact: [] };
    const $scope = { $applyAsync: fn => fn?.() };
    const languageListeners = [];
    const $rootScope = { $on: (name, listener) => {
        languageListeners.push(listener);
        return () => {};
    } };
    const $translate = { use: () => language };
    const clock = { phaseId: 41, startedAt: "2026-12-24T10:00:00.000Z" };
    const dialog = name => ({
        open: async options => {
            calls.opened.push([name, options]);
            return dialogResult;
        },
    });
    const vm = new ActivityDesignController($scope, $rootScope, $translate,
        { getPhaseClock: sessionId => (sessionId === 12 ? clock : null) },
        { readHistory: async () => {
            calls.history += 1;
            return history;
        } },
        dialog("item"), dialog("instructions"), dialog("items"));
    Object.assign(vm, {
        sessionId:  12,
        descriptor: descriptor(),
        designId:   7,
        caseVideos: [],
        version:    0,
        impactOf:   ({ phaseId }) => {
            calls.impact.push(phaseId);
            return { responses: 1, participants: 1, messages: 0 };
        },
        onChanged: ({ result }) => calls.changed.push(result),
    }, bindings);
    vm.$onInit();
    return { vm, calls, clock, languageListeners };
}

// The dashboard read the activity again: a new descriptor reaches the tab.
function receive(vm, nextDescriptor) {
    vm.descriptor = nextDescriptor;
    vm.$onChanges({ descriptor: { isFirstChange: () => false } });
}

describe("the Design tab", () => {
    it("lists every phase of the snapshot, read-only once the activity takes no changes", () => {
        const { vm } = createTab({ bindings: { descriptor: descriptor({ status: "finished" }) } });
        assert.deepEqual(vm.view.phases.map(phase => phase.status), ["finished", "finished", "pending"]);
        assert.equal(vm.view.takesChanges, false);
        assert.ok(vm.view.phases.every(phase => !phase.capabilities.questions
            && phase.items.every(item => !item.capabilities.text)));
    });

    it("opens the item dialog with the phase in progress's context and restart impact", async () => {
        const result = { status: "corrected", restarted: false, phaseId: 41, phaseNumber: 2 };
        const { vm, calls } = createTab({ dialogResult: result });
        const phase = vm.view.phases[1];
        await vm.editItem(phase, phase.items[0]);
        const [[name, options]] = calls.opened;
        assert.equal(name, "item");
        assert.deepEqual([options.sessionId, options.designId, options.phase.key, options.phase.status,
            options.phase.stageId, options.item.itemInstanceId, options.item.number], [12, 7, "p2", "current", 41,
            101, 1]);
        assert.equal(options.snapshotItems, DESIGN.phases[1].items);
        assert.equal(options.designPhases, DESIGN.phases);
        assert.deepEqual(options.impact, { responses: 1, participants: 1, messages: 0 });
        assert.deepEqual(calls.impact, [41]);
        assert.equal(options.phaseClock().startedAt, "2026-12-24T10:00:00.000Z",
            "the dialog reads the activity's kept clock");
        assert.deepEqual(calls.changed, [result]);
        assert.equal(vm.dialogOpen, false);
    });

    it("opens the questions and instructions dialogs of a later phase without an impact", async () => {
        const { vm, calls } = createTab();
        const pending = vm.view.phases[2];
        await vm.editQuestions(pending);
        await vm.editInstructions(pending);
        assert.deepEqual(calls.opened.map(([name, options]) => [name, options.phase.key,
            options.impact ?? null]), [["items", "p3", null], ["instructions", "p3", null]]);
        assert.deepEqual(calls.opened[0][1].caseVideos, []);
        assert.deepEqual(calls.changed, [], "nothing saved, nothing told");
    });

    it("opens the item dialog for a finished phase's texts, with no restart impact", async () => {
        const { vm, calls } = createTab();
        const finished = vm.view.phases[0];
        await vm.editItem(finished, finished.items[0]);
        const [[name, options]] = calls.opened;
        assert.equal(name, "item");
        assert.deepEqual([options.phase.status, options.item.itemInstanceId, options.impact],
            ["finished", 100, null]);
        assert.deepEqual(calls.impact, []);
    });

    it("opens nothing for an element without the capability", async () => {
        const { vm, calls } = createTab();
        const finished = vm.view.phases[0];
        await vm.editQuestions(finished);
        await vm.editInstructions(finished);
        const closed = createTab({ bindings: { descriptor: descriptor({ archived: true }) } });
        const current = closed.vm.view.phases[1];
        await closed.vm.editItem(current, current.items[0]);
        assert.deepEqual([...calls.opened, ...closed.calls.opened], []);
    });

    it("opens one dialog at a time", async () => {
        const { vm, calls } = createTab();
        vm.dialogOpen = true;
        await vm.editItem(vm.view.phases[1], vm.view.phases[1].items[0]);
        assert.deepEqual(calls.opened, []);
    });

    it("changes nothing in place: the view follows the descriptor the dashboard read again", async () => {
        const result = { status: "corrected", restarted: false, phaseId: 41, phaseNumber: 2 };
        const { vm } = createTab({ dialogResult: result });
        const before = vm.view;
        await vm.editItem(vm.view.phases[1], vm.view.phases[1].items[0]);
        assert.equal(vm.view, before, "a saved change waits for the dashboard's read");
        assert.equal(vm.view.phases[1].items[0].edited, false);

        // This dashboard's read, or another dashboard's change through
        // onItemsCorrected: the same new descriptor.
        receive(vm, descriptor({ phases: [{ id: 40, number: 1, items: [instance(100, "a", 2)] },
            { id: 41, number: 2, items: [instance(101, "b", 2)] }] }));
        assert.notEqual(vm.view, before);
        assert.equal(vm.view.phases[1].items[0].edited, true);
        assert.equal(vm.view.phases[1].items[0].revision, 2);
    });

    it("follows the activity once it is finished, without a reload", () => {
        const { vm } = createTab();
        assert.equal(vm.view.phases[1].capabilities.questions, true);
        receive(vm, descriptor({ status: "finished" }));
        assert.equal(vm.view.phases[1].status, "finished");
        assert.equal(vm.view.takesChanges, false);
        assert.equal(vm.view.phases[2].capabilities.questions, false);
    });

    it("marks an item edited once its revision is above 1", () => {
        const { vm } = createTab();
        assert.deepEqual(vm.view.phases.map(phase => phase.items.map(item => item.edited)),
            [[true], [false], [false]]);
    });
});

describe("the history of changes", () => {
    it("is collapsed and not read until it is first expanded", async () => {
        const { vm, calls } = createTab();
        await settle();
        assert.equal(vm.historyOpen, false);
        assert.equal(calls.history, 0);

        await vm.toggleHistory();
        await settle();
        assert.equal(vm.historyOpen, true);
        assert.equal(calls.history, 1);
        assert.deepEqual(vm.historyEntries.map(entry => [entry.kind, entry.item]),
            [["revision", { number: 1, text: "Q?" }]]);

        await vm.toggleHistory();
        await vm.toggleHistory();
        assert.equal(calls.history, 1, "expanding it again reads nothing");
    });

    it("is read again when the dashboard's version changes, once it was read", async () => {
        const { vm, calls } = createTab();
        vm.$onChanges({ version: { isFirstChange: () => false } });
        await settle();
        assert.equal(calls.history, 0, "never expanded, never read");

        await vm.toggleHistory();
        await settle();
        await vm.toggleHistory();
        vm.$onChanges({ version: { isFirstChange: () => false } });
        await settle();
        assert.equal(calls.history, 2, "read again even while collapsed");
    });

    it("dates its entries in the UI language, following a change of language", async () => {
        const history = { ok: true, data: { items: [], restarts: [{ id: 1, phaseId: 41, phaseNumber: 2,
            restartedAt: "2025-03-05T15:04:00.000Z", reason: null, structuralCorrection: false,
            supersededInstances: 1, closedRooms: 0, cancelledJobs: 0 }] } };
        const spanish = createTab({ history, language: "es_CL" });
        await spanish.vm.toggleHistory();
        await settle();
        const [entry] = spanish.vm.historyEntries;
        assert.match(entry.date.label.text, /mar/u);
        assert.doesNotMatch(entry.date.label.text, /AM|PM|\//u, "no en-US short date");
        assert.match(entry.date.full, /2025/u);

        const english = createTab({ history, language: "en_US" });
        await english.vm.toggleHistory();
        await settle();
        assert.match(english.vm.historyEntries[0].date.label.text, /Mar/u);
        assert.equal(english.languageListeners.length, 1);
        english.languageListeners[0]();
        assert.ok(english.vm.historyEntries[0].date);
    });

    it("says when it cannot be read", async () => {
        const { vm } = createTab({ history: { ok: false, status: 500 } });
        await vm.toggleHistory();
        await settle();
        assert.equal(vm.historyFailed, true);
        assert.equal(vm.historyLoading, false);
    });
});

describe("the Design tab's template", () => {
    it("shows each action only on the element's capability, never computing a rule", () => {
        const conditions = [...TEMPLATE.matchAll(/<button[\s\S]*?ng-if="([^"]+)"[\s\S]*?ng-click="([^"]+)"/gu)]
            .map(match => [match[1], match[2]]);
        assert.deepEqual(conditions.filter(([, click]) => click.startsWith("$ctrl.edit")), [
            ["phase.capabilities.questions", "$ctrl.editQuestions(phase)"],
            ["phase.capabilities.instructions", "$ctrl.editInstructions(phase)"],
            ["item.capabilities.text", "$ctrl.editItem(phase, item)"],
        ]);
        assert.doesNotMatch(TEMPLATE, /status\s*[!=]==|revision\s*>/u);
    });

    it("lists every phase, with no phase picker", () => {
        assert.match(TEMPLATE, /ng-repeat="phase in \$ctrl\.view\.phases track by phase\.number"/u);
        assert.doesNotMatch(TEMPLATE, /picker/u);
    });
});
