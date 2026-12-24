// The dashboard's Corrections tab (epic #1414, #1423): the phases with their
// items, the dialogs each action opens, the history, and what the dashboard
// is told after a correction.
/* global setImmediate */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import activityCorrectionsComponent from "../activity-corrections.component.js";

const ActivityCorrectionsController = activityCorrectionsComponent.controller.at(-1);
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
const settle = () => new Promise(resolve => setImmediate(resolve));

function createTab({ history = { ok: true, data: { items: [], restarts: [] } }, dialogResult = null,
    bindings = {}, language = "en_US" } = {}) {
    const calls = { history: 0, opened: [], corrected: [], impact: [] };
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
    const vm = new ActivityCorrectionsController($scope, $rootScope, $translate,
        { getPhaseClock: sessionId => (sessionId === 12 ? clock : null) },
        { readHistory: async () => {
            calls.history += 1;
            return history;
        } },
        dialog("item"), dialog("instructions"), dialog("items"));
    Object.assign(vm, {
        sessionId:       12,
        descriptor:      descriptor(),
        designId:        7,
        selectedPhaseId: null,
        caseVideos:      [],
        version:         0,
        impactOf:        ({ phaseId }) => {
            calls.impact.push(phaseId);
            return { responses: 1, participants: 1, messages: 0 };
        },
        onCorrected: ({ result }) => calls.corrected.push(result),
    }, bindings);
    vm.$onInit();
    return { vm, calls, clock, languageListeners };
}

describe("the Corrections tab", () => {
    it("lists the design's phases and opens on the current one", async () => {
        const { vm, calls } = createTab();
        await settle();
        assert.deepEqual(vm.rows.map(row => row.status), ["finished", "current", "pending"]);
        assert.equal(vm.selected.number, 2);
        assert.equal(calls.history, 1);
        assert.deepEqual(vm.historyEntries, []);
        assert.equal(vm.statusKey(vm.rows[0]), "corrections_phase_status_finished");
    });

    it("follows the navigator's selection of a started phase", () => {
        const { vm } = createTab();
        vm.selectedPhaseId = 40;
        vm.$onChanges({ selectedPhaseId: { isFirstChange: () => false } });
        assert.equal(vm.selected.number, 1);
        vm.selectPhase(3);
        assert.equal(vm.selected.number, 3, "a phase not started can be chosen here");
    });

    it("offers structure and instructions only for the phase in progress and later ones", () => {
        const { vm } = createTab();
        const [finished, current, pending] = vm.rows;
        assert.equal(vm.canEditPhase(finished), false);
        assert.equal(vm.canEditPhase(current), true);
        assert.equal(vm.canEditPhase(pending), true);
        assert.equal(vm.canCorrectItem(finished, finished.items[0]), true, "texts of a finished phase");
        assert.equal(vm.canCorrectItem(pending, pending.items[0]), true);
    });

    it("offers nothing once the activity is finished or archived", () => {
        for (const overrides of [{ status: "finished" }, { archived: true }]) {
            const { vm } = createTab({ bindings: { descriptor: descriptor(overrides) } });
            assert.equal(vm.takesCorrections(), false);
            assert.equal(vm.canCorrectItem(vm.rows[1], vm.rows[1].items[0]), false);
            assert.equal(vm.canEditPhase(vm.rows[2]), false);
        }
    });

    it("opens the Correct dialog with the phase in progress's restart impact", async () => {
        const result = { status: "corrected", restarted: false, phaseId: 41, phaseNumber: 2 };
        const { vm, calls } = createTab({ dialogResult: result });
        await settle();
        const row = vm.rows[1];
        await vm.correctItem(row, row.items[0]);
        const [[name, options]] = calls.opened;
        assert.equal(name, "item");
        assert.deepEqual([options.sessionId, options.designId, options.phase.key, options.item.itemInstanceId],
            [12, 7, "p2", 101]);
        assert.equal(options.snapshotItems, DESIGN.phases[1].items);
        assert.deepEqual(options.impact, { responses: 1, participants: 1, messages: 0 });
        assert.deepEqual(calls.impact, [41]);
        assert.equal(typeof options.phaseClock, "function");
        assert.equal(options.phaseClock().startedAt, "2026-12-24T10:00:00.000Z",
            "the dialog reads the activity's kept clock");
        assert.deepEqual(calls.corrected, [result]);
        assert.equal(calls.history, 2, "the history is read again after a correction");
        assert.equal(vm.dialogOpen, false);
    });

    it("asks no impact for a later phase, and tells nothing when the dialog saved nothing", async () => {
        const { vm, calls } = createTab();
        await vm.editItems(vm.rows[2]);
        await vm.editInstructions(vm.rows[2]);
        assert.deepEqual(calls.opened.map(([name, options]) => [name, options.impact ?? null]),
            [["items", null], ["instructions", null]]);
        assert.deepEqual(calls.corrected, []);
    });

    it("opens one dialog at a time", async () => {
        const { vm, calls } = createTab();
        vm.dialogOpen = true;
        await vm.correctItem(vm.rows[1], vm.rows[1].items[0]);
        assert.deepEqual(calls.opened, []);
    });

    it("lists the history and reads it again when the dashboard says the activity changed", async () => {
        const { vm, calls } = createTab({ history: { ok: true, data: { items: [{ itemInstanceId: 100,
            phaseId: 40, phaseNumber: 1, itemKey: "a", revision: 2, correctedAt: "2026-12-24T10:00:00Z",
            reason: null, superseded: false }], restarts: [] } } });
        await settle();
        assert.deepEqual(vm.historyEntries.map(entry => [entry.kind, entry.item]),
            [["revision", { number: 1, text: "Q?" }]]);
        vm.$onChanges({ version: { isFirstChange: () => false } });
        await settle();
        assert.equal(calls.history, 2);
    });

    it("dates the history in the UI language, following a change of language", async () => {
        const history = { ok: true, data: { items: [], restarts: [{ id: 1, phaseId: 41, phaseNumber: 2,
            restartedAt: "2025-03-05T15:04:00.000Z", reason: null, structuralCorrection: false,
            supersededInstances: 1, closedRooms: 0, cancelledJobs: 0 }] } };
        const spanish = createTab({ history, language: "es_CL" });
        await settle();
        const [entry] = spanish.vm.historyEntries;
        assert.match(entry.date.label.text, /mar/u);
        assert.doesNotMatch(entry.date.label.text, /AM|PM|\//u, "no en-US short date");
        assert.match(entry.date.full, /2025/u);

        const english = createTab({ history, language: "en_US" });
        await settle();
        assert.match(english.vm.historyEntries[0].date.label.text, /Mar/u);
        assert.equal(english.languageListeners.length, 1);
        english.languageListeners[0]();
        assert.ok(english.vm.historyEntries[0].date);
    });

    it("shows the last phase of a finished activity as finished", () => {
        const { vm } = createTab({ bindings: { descriptor: descriptor({ status: "finished" }) } });
        assert.deepEqual(vm.rows.map(row => row.status), ["finished", "finished", "pending"]);
    });

    it("says what a phase takes only while the activity takes corrections", () => {
        const open = createTab();
        assert.deepEqual(open.vm.rows.map(row => open.vm.phaseHelpKey(row)), [
            "corrections_phase_help_finished", "corrections_phase_help_current",
            "corrections_phase_help_pending",
        ]);
        for (const overrides of [{ status: "finished" }, { archived: true }]) {
            const closed = createTab({ bindings: { descriptor: descriptor(overrides) } });
            assert.deepEqual(closed.vm.rows.map(row => closed.vm.phaseHelpKey(row)), [null, null, null],
                "only the activity's banner shows");
        }
    });

    it("follows the activity once it is finished, without a reload", () => {
        const { vm } = createTab();
        assert.equal(vm.canEditPhase(vm.rows[1]), true);
        vm.descriptor = descriptor({ status: "finished" });
        vm.$onChanges({ descriptor: { isFirstChange: () => false } });
        assert.equal(vm.selected.status, "finished");
        assert.equal(vm.takesCorrections(), false);
        assert.equal(vm.canEditPhase(vm.selected), false);
        assert.equal(vm.phaseHelpKey(vm.selected), null);
    });

    it("says when the history cannot be read", async () => {
        const { vm } = createTab({ history: { ok: false, status: 500 } });
        await settle();
        assert.equal(vm.historyFailed, true);
        assert.equal(vm.historyLoading, false);
    });

    it("shows a corrected item's revision", () => {
        const { vm } = createTab();
        assert.equal(vm.rows[0].items[0].revision, 2);
    });
});
