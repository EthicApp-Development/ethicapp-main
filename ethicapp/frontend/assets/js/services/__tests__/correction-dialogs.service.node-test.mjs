// The dashboard's correction and restart dialogs (epic #1414, #1423, wave 4
// contract 26), their client service and their templates. AngularJS
// services are fakes; the templates are read as text.
/* global URL, setImmediate */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { ActivityCorrectionsService } from "../activity-corrections.service.js";
import {
    ItemCorrectionDialogService,
    ItemCorrectionModalController,
} from "../item-correction-dialog.service.js";
import { PhaseInstructionsModalController } from "../phase-instructions-dialog.service.js";
import { PhaseItemsModalController } from "../phase-items-dialog.service.js";
import { PhaseRestartDialogService, PhaseRestartModalController } from "../phase-restart-dialog.service.js";

const ASSETS = new URL("../../../", import.meta.url);
const fragment = name => readFileSync(new URL(`static/views/teacher/fragments/${name}`, ASSETS), "utf8");
const locale = name => JSON.parse(readFileSync(new URL(`locales/${name}.json`, ASSETS), "utf8"));

const SD = "semantic-differential";
const DEFINITION = Object.freeze({
    q_text: "Is it fair?", l_pole: "No", r_pole: "Yes", points: 7, just_required: false,
    justification_minimum_length_required: false, min_just_length: 0,
});
const snapshotItem = (key, definition = DEFINITION) =>
    ({ key, type: SD, definitionSchema: "semantic-differential/v1", definition: { ...definition } });
const SNAPSHOT_ITEMS = [snapshotItem("a"), snapshotItem("b")];
const IMPACT = { responses: 4, participants: 2, messages: 3 };

function modal() {
    const closed = [];
    const dismissed = [];
    const closing = [];
    const $scope = {
        $applyAsync: fn => fn?.(),
        $on:         (name, handler) => closing.push(handler),
    };
    const instance = { close: result => closed.push(result), dismiss: reason => dismissed.push(reason) };
    return { $scope, instance, closed, dismissed, closing };
}

// A corrections service whose answers the test gives, recording each call.
function fakeService(answers = []) {
    const calls = [];
    const next = (name, args) => {
        calls.push([name, ...args]);
        const answer = answers.shift() ?? { ok: true, status: 200, data: { status: "corrected" } };
        return Promise.resolve(typeof answer === "function" ? answer() : answer);
    };
    return {
        calls,
        correctItemInstance:      (...args) => next("correctItemInstance", args),
        correctSnapshotItem:      (...args) => next("correctSnapshotItem", args),
        correctPhaseItems:        (...args) => next("correctPhaseItems", args),
        correctPhaseInstructions: (...args) => next("correctPhaseInstructions", args),
    };
}

function itemDialog({ status = "current", answers = [], item = {}, phaseClock = null } = {}) {
    const service = fakeService(answers);
    const m = modal();
    const dialog = {
        service,
        sessionId:     12,
        designId:      7,
        phase:         { number: 2, key: "p2", status, stageId: status === "pending" ? null : 41 },
        item:          { number: 1, key: "a", type: SD, definition: { ...DEFINITION },
            itemInstanceId: status === "pending" ? null : 100, revision: 1, ...item },
        snapshotItems: SNAPSHOT_ITEMS,
        designPhases:  [{ key: "p1", items: [] }, { key: "p2", items: SNAPSHOT_ITEMS }],
        impact:        IMPACT,
        phaseClock,
        saved:         null,
    };
    const ctrl = new ItemCorrectionModalController(m.$scope, m.instance, dialog);
    return { ctrl, service, dialog, ...m };
}

describe("ActivityCorrectionsService", () => {
    function http(reject = null) {
        const calls = [];
        const answer = method => async (url, body) => {
            calls.push([method, url, body]);
            if (reject) {
                throw reject;
            }
            return { status: 200, data: { status: "corrected" } };
        };
        return { calls, $http: { get: answer("get"), patch: answer("patch"), put: answer("put") } };
    }

    it("calls the correction routes with their bodies", async () => {
        const { calls, $http } = http();
        const service = ActivityCorrectionsService($http);
        await service.correctItemInstance(12, 100, { definition: DEFINITION, reason: "Typo" });
        await service.correctSnapshotItem(12, "p3", "k", { definition: DEFINITION, applyToDesign: true });
        await service.correctPhaseItems(12, "p2", { items: SNAPSHOT_ITEMS, restart: true, reason: null,
            expectedStartedAt: "2026-12-24T10:00:00.000Z" });
        await service.correctPhaseItems(12, "p3", { items: SNAPSHOT_ITEMS,
            expectedStartedAt: "2026-12-24T10:00:00.000Z" });
        await service.correctPhaseInstructions(12, "p2", { instructions: "Read" });
        const history = await service.readHistory(12);
        assert.deepEqual(calls, [
            ["patch", "/activities/12/items/100", { definition: DEFINITION, reason: "Typo", applyToDesign: false }],
            ["patch", "/activities/12/phases/p3/items/k", { definition: DEFINITION, applyToDesign: true }],
            ["put", "/activities/12/phases/p2/items",
                { items: SNAPSHOT_ITEMS, restart: true, reason: null, applyToDesign: false,
                    expectedStartedAt: "2026-12-24T10:00:00.000Z" }],
            ["put", "/activities/12/phases/p3/items",
                { items: SNAPSHOT_ITEMS, restart: false, reason: null, applyToDesign: false }],
            ["patch", "/activities/12/phases/p2/instructions", { instructions: "Read", applyToDesign: false }],
            ["get", "/activities/12/corrections", undefined],
        ]);
        assert.deepEqual(history, { ok: true, status: 200, code: null, data: { status: "corrected" } });
    });

    it("resolves a refusal with its code, never throwing", async () => {
        const { $http } = http({ status: 409, data: { error: "x", code: "RESTART_REQUIRED" } });
        const outcome = await ActivityCorrectionsService($http).correctPhaseItems(12, "p2", { items: [] });
        assert.deepEqual([outcome.ok, outcome.status, outcome.code], [false, 409, "RESTART_REQUIRED"]);
    });
});

describe("the Correct dialog", () => {
    it("sends a text correction of the phase in progress to the item instance, with its reason", async () => {
        const { ctrl, service, closed } = itemDialog();
        assert.equal(ctrl.canSave(), false, "nothing changed yet");
        ctrl.definition.q_text = "Is it just?";
        ctrl.form.reason = "  Clearer  ";
        ctrl.form.applyToDesign = true;
        assert.equal(ctrl.plan().action, "text-instance");
        await ctrl.save();
        assert.deepEqual(service.calls, [["correctItemInstance", 12, 100,
            { definition: { ...DEFINITION, q_text: "Is it just?" }, reason: "Clearer", applyToDesign: true }]]);
        assert.equal(closed.length, 1);
        assert.equal(closed[0].status, "corrected");
    });

    it("sends a text correction of a phase not started to the snapshot, without a reason", async () => {
        const { ctrl, service } = itemDialog({ status: "pending" });
        assert.equal(ctrl.takesReason, false);
        ctrl.definition.l_pole = "Never";
        await ctrl.save();
        assert.deepEqual(service.calls, [["correctSnapshotItem", 12, "p2", "a",
            { definition: { ...DEFINITION, l_pole: "Never" }, applyToDesign: false }]]);
    });

    it("sends a structural correction of a later phase as the whole item list, without a restart", async () => {
        const { ctrl, service } = itemDialog({ status: "pending" });
        ctrl.definition.points = 5;
        assert.deepEqual(ctrl.plan(), { action: "structural", restart: false });
        await ctrl.save();
        const [[name, sessionId, phaseKey, body]] = service.calls;
        assert.deepEqual([name, sessionId, phaseKey, body.restart, body.reason], ["correctPhaseItems", 12, "p2", false, null]);
        assert.deepEqual(body.items.map(item => [item.key, item.definition.points]), [["a", 5], ["b", 7]]);
    });

    it("asks before restarting the phase in progress, then sends restart: true", async () => {
        const { ctrl, service, closed } = itemDialog({
            answers: [{ ok: true, status: 200, data: { status: "corrected", restarted: true, phaseId: 41,
                phaseNumber: 2 } }],
        });
        ctrl.definition.just_required = true;
        ctrl.normalizeJustification();
        ctrl.form.reason = "Ask why";
        await ctrl.save();
        assert.equal(ctrl.step, "confirm-restart");
        assert.deepEqual(service.calls, [], "nothing is sent before the teacher confirms");
        assert.deepEqual(ctrl.impact, IMPACT);

        await ctrl.confirmRestart();
        assert.equal(service.calls[0][3].restart, true);
        assert.equal(service.calls[0][3].reason, "Ask why");
        assert.deepEqual(closed, [{ status: "corrected", restarted: true, phaseId: 41, phaseNumber: 2,
            savedKey: "corrections_saved_restarted" }]);
    });

    it("refuses a structural change of a finished phase", () => {
        const { ctrl } = itemDialog({ status: "finished" });
        assert.equal(ctrl.structureEditable, false);
        ctrl.definition.points = 4;
        assert.equal(ctrl.plan().action, "refused");
        assert.equal(ctrl.canSave(), false);
    });

    it("follows the server when it finds a structural change in a text correction", async () => {
        const pending = itemDialog({ status: "pending", answers: [{ ok: false, status: 422, code: "STRUCTURAL_CHANGE" }] });
        pending.ctrl.definition.q_text = "x";
        await pending.ctrl.save();
        assert.deepEqual(pending.service.calls.map(call => call[0]), ["correctSnapshotItem", "correctPhaseItems"]);

        const current = itemDialog({ answers: [{ ok: false, status: 422, code: "STRUCTURAL_CHANGE" }] });
        current.ctrl.definition.q_text = "x";
        await current.ctrl.save();
        assert.equal(current.ctrl.step, "confirm-restart");
    });

    it("confirms a restart the server asks for (RESTART_REQUIRED)", async () => {
        const { ctrl } = itemDialog({ status: "pending", answers: [{ ok: false, status: 409, code: "RESTART_REQUIRED" }] });
        ctrl.definition.points = 3;
        await ctrl.save();
        assert.equal(ctrl.step, "confirm-restart");
    });

    it("keeps the dialog open with the refusal's message", async () => {
        const { ctrl, closed } = itemDialog({ answers: [{ ok: false, status: 409, code: "ITEM_SUPERSEDED" }] });
        ctrl.definition.q_text = "x";
        await ctrl.save();
        assert.equal(ctrl.step, "edit");
        assert.equal(ctrl.error.key, "corrections_error_item_superseded");
        assert.deepEqual(closed, []);
        assert.equal(ctrl.submitting, false);
    });

    it("shows what reached the design before closing, design-changed with a link", async () => {
        const { ctrl, closed, dialog } = itemDialog({
            answers: [{ ok: true, status: 200, data: { status: "corrected", design: { error: "design-changed" } } }],
        });
        ctrl.definition.q_text = "x";
        ctrl.form.applyToDesign = true;
        await ctrl.save();
        assert.equal(ctrl.step, "result");
        assert.equal(ctrl.designView.editUrl, "#!/designs/7/edit");
        assert.deepEqual(closed, []);
        assert.equal(dialog.saved.status, "corrected", "kept for a dialog closed with Escape");
        ctrl.close();
        assert.equal(closed.length, 1);
    });

    it("cannot be closed while the request runs", async () => {
        let release;
        const { ctrl, closing, dismissed } = itemDialog({
            answers: [() => new Promise(resolve => {
                release = () => resolve({ ok: true, status: 200, data: { status: "corrected" } });
            })],
        });
        ctrl.definition.q_text = "x";
        const saving = ctrl.save();
        assert.equal(ctrl.submitting, true);
        assert.equal(ctrl.canSave(), false, "a second click sends nothing");
        ctrl.cancel();
        assert.deepEqual(dismissed, []);
        let prevented = false;
        closing.forEach(handler => handler({ preventDefault: () => { prevented = true; } }, "escape", false));
        assert.equal(prevented, true);
        release();
        await saving;
    });

    it("opens with the item's dialog and resolves what was saved, also when dismissed", async () => {
        const opened = [];
        const $uibModal = { open: options => {
            opened.push(options);
            const dialog = options.resolve.dialog();
            dialog.saved = { status: "corrected" };
            return { result: Promise.reject(new Error("escape")) };
        } };
        const result = await ItemCorrectionDialogService($uibModal, {}).open({
            sessionId: 12, phase: { number: 1 }, item: { number: 1 },
        });
        assert.deepEqual(result, { status: "corrected" });
        assert.match(opened[0].templateUrl, /item-correction-modal\.template\.html$/u);
        assert.equal(opened[0].backdrop, "static");
    });
});

describe("the Edit instructions dialog", () => {
    function instructionsDialog(contentType = null, answers = []) {
        const service = fakeService(answers);
        const m = modal();
        const ctrl = new PhaseInstructionsModalController(m.$scope, m.instance, {
            service, sessionId: 12, designId: 7, designPhases: [],
            phase: { number: 3, key: "p3", status: "pending", stageId: null, instructions: "Read",
                instructionsContentType: contentType },
        });
        return { ctrl, service, ...m };
    }

    it("keeps the content type and sends the instructions", async () => {
        const { ctrl, service, closed } = instructionsDialog("text/plain");
        assert.equal(ctrl.editor, "plain");
        assert.equal(instructionsDialog("text/markdown").ctrl.editor, "markdown");
        assert.equal(ctrl.canSave(), false);
        ctrl.form.instructions = "   ";
        assert.equal(ctrl.canSave(), false, "empty instructions are not sent");
        ctrl.form.instructions = "Read the case";
        await ctrl.save();
        assert.deepEqual(service.calls, [["correctPhaseInstructions", 12, "p3",
            { instructions: "Read the case", applyToDesign: false }]]);
        assert.equal(closed.length, 1);
    });

    it("says why a correction was refused", async () => {
        const { ctrl } = instructionsDialog(null, [{ ok: false, status: 409, code: "PHASE_FINISHED" }]);
        ctrl.form.instructions = "New";
        await ctrl.save();
        assert.equal(ctrl.error.key, "corrections_error_phase_finished");
    });
});

describe("the Edit questions dialog", () => {
    function itemsDialog(status = "pending", answers = []) {
        const service = fakeService(answers);
        const m = modal();
        const ctrl = new PhaseItemsModalController(m.$scope, m.instance, {
            service, sessionId: 12, designId: 7, designPhases: [], impact: IMPACT,
            phase: { number: 2, key: "p2", status, stageId: 41, snapshotItems: SNAPSHOT_ITEMS },
        });
        return { ctrl, service, ...m };
    }

    it("adds, removes and reorders, and sends the list for a later phase", async () => {
        const { ctrl, service } = itemsDialog();
        assert.equal(ctrl.canSave(), false);
        ctrl.move(0, 1);
        ctrl.add();
        const added = ctrl.items.at(-1);
        assert.equal(ctrl.isNew(added), true);
        added.definition.q_text = "New?";
        ctrl.remove(1);
        assert.equal(ctrl.change().kind, "structural");
        await ctrl.save();
        const [[name, , phaseKey, body]] = service.calls;
        assert.deepEqual([name, phaseKey, body.restart, body.reason], ["correctPhaseItems", "p2", false, null]);
        assert.deepEqual(body.items.map(item => item.key), ["b", added.key]);
        assert.equal(SNAPSHOT_ITEMS.length, 2, "the snapshot's items are not touched");
    });

    it("asks before restarting the phase in progress", async () => {
        const { ctrl, service } = itemsDialog("current",
            [{ ok: true, status: 200, data: { status: "unchanged", restarted: false } }]);
        assert.equal(ctrl.takesReason, true);
        ctrl.move(0, 1);
        await ctrl.save();
        assert.equal(ctrl.step, "confirm-restart");
        assert.deepEqual(service.calls, []);
        await ctrl.confirmRestart();
        assert.equal(service.calls[0][3].restart, true);
    });

    it("says why the server refused", async () => {
        const { ctrl } = itemsDialog("pending", [{ ok: false, status: 422, code: "CONTEXT_ITEMS_REMOVED" }]);
        ctrl.remove(0);
        await ctrl.save();
        assert.equal(ctrl.error.key, "corrections_error_context_items_removed");
    });
});

describe("the Restart phase dialog", () => {
    function restartDialog(outcome) {
        const reasons = [];
        const m = modal();
        const ctrl = new PhaseRestartModalController(m.$scope, m.instance, {
            phaseNumber: 2, impact: IMPACT,
            restart:     async reason => {
                reasons.push(reason);
                return outcome;
            },
        });
        return { ctrl, reasons, ...m };
    }

    it("restarts with the reason and closes", async () => {
        const { ctrl, reasons, closed } = restartDialog({ ok: true, status: 200, data: {} });
        ctrl.form.reason = "  Wrong case ";
        await ctrl.confirm();
        assert.deepEqual(reasons, ["Wrong case"]);
        assert.deepEqual(closed, [{ restarted: true, alreadyRestarted: false, phaseNumber: 2 }]);
    });

    it("closes saying the phase was already restarted (409 PHASE_RESTARTED)", async () => {
        const { ctrl, closed } = restartDialog({ ok: false, status: 409, code: "PHASE_RESTARTED" });
        await ctrl.confirm();
        assert.deepEqual(closed, [{ restarted: false, alreadyRestarted: true, phaseNumber: 2 }]);
    });

    it("keeps other refusals open with their message", async () => {
        const { ctrl, closed } = restartDialog({ ok: false, status: 409, code: "PHASE_NOT_CURRENT" });
        await ctrl.confirm();
        assert.deepEqual(closed, []);
        assert.equal(ctrl.error.key, "corrections_error_phase_not_current");
    });

    it("takes expectedStartedAt when it opens and sends that one", async () => {
        const calls = [];
        const listeners = new Map();
        let clockStart = "2026-12-24T10:00:00.000Z";
        const stateService = {
            restartExpectation: async () => clockStart,
            restartPhase:       async (...args) => {
                calls.push(args);
                return { ok: false, status: 409, code: "PHASE_RESTARTED" };
            },
            registerListener:   (name, callback) => listeners.set(callback, name),
            unregisterListener: (name, callback) => listeners.delete(callback),
        };
        const $uibModal = { open: options => {
            // Another dashboard restarts the phase while the dialog is open.
            clockStart = "2026-12-24T10:05:00.000Z";
            return { result: options.resolve.dialog().restart("why").then(() => ({ alreadyRestarted: true })) };
        } };
        const result = await PhaseRestartDialogService($uibModal, stateService)
            .open({ sessionId: 12, phaseId: 41, phaseNumber: 2, impact: IMPACT });
        assert.deepEqual(calls, [[12, 41, { reason: "why", expectedStartedAt: "2026-12-24T10:00:00.000Z" }]]);
        assert.deepEqual(result, { alreadyRestarted: true });
        assert.equal(listeners.size, 0, "the restart listener goes with the dialog");
    });

    it("closes saying the phase was already restarted when a restart is announced meanwhile", async () => {
        let follow = null;
        let closeDialog = null;
        const stateService = {
            restartExpectation: async () => "2026-12-24T10:00:00.000Z",
            restartPhase:       async () => ({ ok: true }),
            registerListener:   (name, callback) => {
                assert.equal(name, "onPhaseTransition");
                follow = callback;
            },
            unregisterListener() {},
        };
        const $uibModal = { open: (options) => {
            const m = modal();
            const result = new Promise((resolve) => {
                closeDialog = resolve;
            });
            m.instance.close = value => closeDialog(value);
            new PhaseRestartModalController(m.$scope, m.instance, options.resolve.dialog());
            return { result };
        } };
        const opening = PhaseRestartDialogService($uibModal, stateService)
            .open({ sessionId: 12, phaseId: 41, phaseNumber: 2 });
        await new Promise(resolve => setImmediate(resolve));
        follow({ sessionId: 12, phaseId: 40, phaseNumber: 1, reason: "restart" });
        follow({ sessionId: 12, phaseId: 41, phaseNumber: 2, reason: "teacher" });
        follow({ sessionId: 99, phaseId: 41, phaseNumber: 2, reason: "restart" });
        follow({ sessionId: 12, phaseId: 41, phaseNumber: 2, reason: "restart" });
        assert.deepEqual(await opening, { restarted: false, alreadyRestarted: true, phaseNumber: 2 });
    });

    it("does not take its own restart for another one", async () => {
        let release;
        const m = modal();
        const dialog = {
            phaseNumber: 2,
            restart:     () => new Promise(resolve => {
                release = () => resolve({ ok: true });
            }),
        };
        const ctrl = new PhaseRestartModalController(m.$scope, m.instance, dialog);
        const running = ctrl.confirm();
        dialog.onRestartedElsewhere();
        release();
        await running;
        assert.deepEqual(m.closed, [{ restarted: true, alreadyRestarted: false, phaseNumber: 2 }]);
    });
});

describe("a structural restart after a restart elsewhere", () => {
    const SEEN = "2026-12-24T10:00:00.000Z";
    const clock = startedAt => ({ phaseId: 41, startedAt, finished: false });

    it("is not sent when the phase restarted since the dialog opened (Correct)", async () => {
        let current = clock(SEEN);
        const { ctrl, service } = itemDialog({ phaseClock: () => current });
        ctrl.definition.points = 4;
        await ctrl.save();
        assert.equal(ctrl.step, "confirm-restart");
        current = clock("2026-12-24T10:05:00.000Z");
        await ctrl.confirmRestart();
        assert.deepEqual(service.calls, []);
        assert.equal(ctrl.step, "edit");
        assert.equal(ctrl.error.key, "corrections_error_restarted_meanwhile");
    });

    it("sends the start it saw, and says a 409 PHASE_RESTARTED left the change unapplied (Correct)",
        async () => {
            const { ctrl, service } = itemDialog({
                phaseClock: () => clock(SEEN),
                answers:    [{ ok: false, status: 409, code: "PHASE_RESTARTED",
                    data: { startedAt: "2026-12-24T10:05:00.000Z" } }],
            });
            ctrl.definition.points = 4;
            await ctrl.save();
            await ctrl.confirmRestart();
            assert.equal(service.calls[0][3].expectedStartedAt, SEEN);
            assert.equal(ctrl.step, "edit");
            assert.equal(ctrl.error.key, "corrections_error_restarted_not_applied");
        });

    it("sends no start without a restart", async () => {
        const { ctrl, service } = itemDialog({ status: "pending", phaseClock: () => clock(SEEN) });
        ctrl.definition.points = 4;
        await ctrl.save();
        assert.equal(service.calls[0][3].expectedStartedAt, null);
    });

    it("is sent when the phase did not restart (Edit questions)", async () => {
        const service = fakeService();
        const m = modal();
        const ctrl = new PhaseItemsModalController(m.$scope, m.instance, {
            service, sessionId: 12, designId: 7, designPhases: [], impact: IMPACT,
            phaseClock: () => clock(SEEN),
            phase:      { number: 2, key: "p2", status: "current", stageId: 41, snapshotItems: SNAPSHOT_ITEMS },
        });
        ctrl.move(0, 1);
        await ctrl.save();
        await ctrl.confirmRestart();
        assert.equal(service.calls.length, 1);
        assert.equal(service.calls[0][3].restart, true);
        assert.equal(service.calls[0][3].expectedStartedAt, SEEN);
    });

    it("says a 409 PHASE_RESTARTED left the change unapplied (Edit questions)", async () => {
        const service = fakeService([{ ok: false, status: 409, code: "PHASE_RESTARTED",
            data: { startedAt: "2026-12-24T10:05:00.000Z" } }]);
        const m = modal();
        const ctrl = new PhaseItemsModalController(m.$scope, m.instance, {
            service, sessionId: 12, designId: 7, designPhases: [], impact: IMPACT,
            phaseClock: () => clock(SEEN),
            phase:      { number: 2, key: "p2", status: "current", stageId: 41, snapshotItems: SNAPSHOT_ITEMS },
        });
        ctrl.move(0, 1);
        await ctrl.save();
        await ctrl.confirmRestart();
        assert.equal(service.calls.length, 1, "the request was sent");
        assert.equal(ctrl.step, "edit");
        assert.equal(ctrl.error.key, "corrections_error_restarted_not_applied");
    });

    it("is not sent when a phase that started meanwhile restarted again (Edit questions)", async () => {
        let current = clock(SEEN);
        const service = fakeService([{ ok: false, status: 409, code: "RESTART_REQUIRED",
            data: { phaseId: 41, phaseNumber: 2 } }]);
        const m = modal();
        const ctrl = new PhaseItemsModalController(m.$scope, m.instance, {
            service, sessionId: 12, designId: 7, designPhases: [], impact: IMPACT,
            phaseClock: () => current,
            phase:      { number: 2, key: "p2", status: "pending", stageId: null, snapshotItems: SNAPSHOT_ITEMS },
        });
        ctrl.move(0, 1);
        await ctrl.save();
        assert.equal(ctrl.step, "confirm-restart", "the phase started meanwhile");
        current = clock("2026-12-24T10:07:00.000Z");
        await ctrl.confirmRestart();
        assert.equal(service.calls.length, 1, "only the first request was sent");
        assert.equal(ctrl.error.key, "corrections_error_restarted_meanwhile");
    });
});

describe("the dialogs' templates", () => {
    const TEMPLATES = ["item-correction-modal.template.html", "phase-instructions-modal.template.html",
        "phase-items-modal.template.html", "phase-restart-modal.template.html",
        "correction-error.template.html", "correction-restart-confirm.template.html",
        "phase-restart-impact.template.html", "correction-design-result.template.html",
        "activity-design.template.html"];

    it("have every text they use in both locales, and call people participants", () => {
        const keys = new Set(TEMPLATES.flatMap(name =>
            [...fragment(name).matchAll(/'([a-z0-9_A-Z]+)' \| translate/gu)].map(match => match[1])));
        assert.ok(keys.size > 40);
        for (const name of ["es_CL", "en_US"]) {
            const catalog = locale(name);
            for (const key of keys) {
                assert.equal(typeof catalog[key], "string", `${name} ${key}`);
            }
            const added = Object.entries(catalog)
                .filter(([key]) => key.startsWith("corrections_") || key.includes("restart"))
                .map(([, text]) => text).join(" ");
            assert.doesNotMatch(added, /\bstudents?\b|\bestudiantes?\b|\balumnos?\b/iu);
        }
    });

    it("use small default buttons for the Design tab's actions (#1444)", () => {
        const tab = fragment("activity-design.template.html");
        const classes = [...tab.matchAll(/<button[^>]*?\sclass="([^"]*)"/gu)].map(match => match[1]);
        assert.ok(classes.length >= 4);
        for (const buttonClass of classes) {
            // The history's toggle is a link that expands its section.
            assert.match(buttonClass, /btn btn-default btn-sm|btn btn-link activity-design-history-toggle/u);
        }
    });

    it("put the optional note behind \"Add a note\" (#1444)", () => {
        for (const name of ["item-correction-modal.template.html", "phase-items-modal.template.html"]) {
            const template = fragment(name);
            assert.match(template, /'corrections_add_note' \| translate/u, name);
            assert.match(template, /ng-if="\$ctrl\.noteOpen"[\s\S]*ng-model="\$ctrl\.form\.reason"/u, name);
        }
    });

    it("never call a change a correction in either locale (#1444)", () => {
        for (const [name, pattern] of [["es_CL", /correcci|corregi|corrig|correg/iu], ["en_US", /correct/iu]]) {
            const catalog = locale(name);
            const texts = Object.entries(catalog)
                .filter(([key]) => key.startsWith("corrections_") || key.startsWith("dashboard_"))
                .map(([key, text]) => [key, text]);
            assert.ok(texts.length > 100);
            for (const [key, text] of texts) {
                assert.doesNotMatch(text, pattern, `${name} ${key}`);
            }
        }
    });
});
