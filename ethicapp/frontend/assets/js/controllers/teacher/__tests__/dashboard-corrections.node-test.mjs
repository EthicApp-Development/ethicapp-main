// The dashboard follows corrections and restarts (epic #1414, #1423, wave 4
// contract 26): a restart rebuilds the phase's rows with fresh data and
// closes its detail panel without changing tab; a correction brings the
// corrected snapshot and texts; the restart dialog gets the phase in progress
// and what moves to the superseded run; the teacher is told what happened.
/* global console, setImmediate */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DashboardController } from "../dashboard.controller.js";
import { activityControlsDirective } from "../../../directives/activity-controls.directive.js";

const SESSION_ID = 12;
const CORRECTED_DESIGN = { schemaVersion: "ethicapp-design/v2", phases: [{}, {}, { corrected: true }] };

async function createDashboard() {
    const listeners = {};
    const state = {
        descriptor: {
            designId:     7,
            status:       "in_progress",
            currentPhase: { id: 41, number: 2 },
            phases:       [{ id: 40, number: 1 }, { id: 41, number: 2, mode: "team" }],
            design:       { schemaVersion: "ethicapp-design/v2", phases: [{}, {}, {}] },
        },
        users:     [{ id: 1, name: "Ana", role: "A" }],
        responses: [{ phaseId: 41, responses: [{ itemInstanceId: 5, userId: 1 }, { itemInstanceId: 6, userId: 1 }] }],
    };
    const followed = [];
    const posts = [];
    const $scope = {
        navigateTo() {},
        $on() {},
        $applyAsync: fn => fn(),
    };
    const ActivityStateService = {
        subscribeToActivityEvents: () => () => {},
        registerListener(name, callback) {
            (listeners[name] ||= []).push(callback);
        },
        unregisterListener() {},
        loadActivityState:  async () => state,
        getInstancedPhases: async () => [],
        getPhaseClock:      () => null,
        followCorrection:   (sessionId, correction) => followed.push([sessionId, correction]),
        // The finish and the read that follows it (#1440).
        finishActivity:     async (sessionId) => {
            posts.push(`/activities/${sessionId}/finish`);
            if (state.finishError) {
                throw state.finishError;
            }
            followed.push(["finished", sessionId]);
            return {};
        },
    };
    const toasts = [];
    const $translate = Object.assign(async key => key, {
        instant: (key, params) => `${key}${params ? JSON.stringify(params) : ""}`,
    });
    const vm = {};
    const $http = {};
    DashboardController.call(vm, $scope, { id: String(SESSION_ID) }, $http,
        $translate, fn => fn(), ActivityStateService, { takeLaunchNotice: () => [] },
        { getDesignById: async () => ({ id: 7, design: state.descriptor.design }) },
        { getCaseByDesignId: async () => null }, null,
        { innerWidth: 1920, document: { title: "EthicApp" } },
        { create: options => toasts.push(options) }, () => 0);
    await new Promise(resolve => setImmediate(resolve));

    const updated = [];
    vm.updateDashboardPhaseData = async (phaseId, options) => updated.push([phaseId, options]);
    vm.dashboardPhaseData = [
        { descriptor: { id: 40, number: 1 }, state: [] },
        { descriptor: { id: 41, number: 2 }, state: [],
            chatMessageCount: [{ chatRoomId: 3, userId: 1, messageCount: 4 }] },
    ];
    const advanced = [];
    vm.activatePhaseTabById = phaseId => advanced.push(phaseId);
    return {
        vm, state, toasts, updated, advanced, followed, posts,
        notify: (name, data) => Promise.all((listeners[name] || []).map(callback => callback(data))),
    };
}

describe("DashboardController corrections and restarts (#1423)", () => {
    it("rebuilds a restarted phase, closes its detail and stays on the tab", async () => {
        const dashboard = await createDashboard();
        dashboard.vm.selectMainTab("corrections");
        dashboard.vm.detail = { key: "group:7", phaseId: 41 };
        dashboard.state.descriptor = { ...dashboard.state.descriptor, design: CORRECTED_DESIGN };

        await dashboard.notify("onPhaseTransition",
            { sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2, reason: "restart" });

        assert.deepEqual(dashboard.updated, [[41, { fresh: true }]]);
        assert.equal(dashboard.vm.detail, null);
        assert.equal(dashboard.vm.mainTab, "corrections");
        assert.deepEqual(dashboard.advanced, [], "a restart does not move the view");
        assert.equal(dashboard.vm.correctionsVersion, 1);
        assert.equal(dashboard.vm.designObj, CORRECTED_DESIGN, "a structural restart changed the snapshot");
        assert.deepEqual(dashboard.toasts, []);
    });

    it("rebuilds a corrected started phase with the corrected snapshot", async () => {
        const dashboard = await createDashboard();
        dashboard.state.descriptor = { ...dashboard.state.descriptor, design: CORRECTED_DESIGN };

        await dashboard.notify("onItemsCorrected", { sessionId: SESSION_ID, phaseId: 40, phaseNumber: 1,
            items: [{ itemInstanceId: 5, revision: 2 }], instructionsCorrected: false });

        assert.equal(dashboard.vm.designObj, CORRECTED_DESIGN);
        assert.deepEqual(dashboard.updated, [[40, { fresh: true }]]);
        assert.equal(dashboard.vm.correctionsVersion, 1);
    });

    it("only takes the snapshot for a phase not started, and ignores another activity", async () => {
        const dashboard = await createDashboard();
        await dashboard.notify("onItemsCorrected", { sessionId: SESSION_ID, phaseId: null, items: [] });
        await dashboard.notify("onItemsCorrected", { sessionId: 99, phaseId: 40, items: [] });
        assert.deepEqual(dashboard.updated, []);
        assert.equal(dashboard.vm.correctionsVersion, 1);
    });

    it("gives the restart dialog the phase in progress and what moves to the superseded run", async () => {
        const dashboard = await createDashboard();
        assert.equal(dashboard.vm.canRestartPhase(), true);
        assert.deepEqual(dashboard.vm.restartContext(), {
            sessionId:   SESSION_ID,
            phaseId:     41,
            phaseNumber: 2,
            impact:      { responses: 2, participants: 1, messages: 4 },
        });
        dashboard.vm.isActivityFinished = true;
        assert.equal(dashboard.vm.canRestartPhase(), false);
        assert.equal(dashboard.vm.restartContext(), null);
    });

    it("follows a saved correction at once and says what happened", async () => {
        const dashboard = await createDashboard();
        dashboard.vm.afterCorrection({ status: "corrected", restarted: true, phaseId: 41, phaseNumber: 2,
            savedKey: "corrections_saved_restarted" });
        dashboard.vm.afterCorrection({ status: "unchanged", restarted: false, phaseId: null, phaseNumber: 3,
            savedKey: "corrections_saved_unchanged" });
        dashboard.vm.afterCorrection(null);

        assert.deepEqual(dashboard.followed, [
            [SESSION_ID, { phaseId: 41, phaseNumber: 2, restartedPhaseId: 41 }],
            [SESSION_ID, { phaseId: null, phaseNumber: 3, restartedPhaseId: null }],
        ]);
        assert.deepEqual(dashboard.toasts.map(toast => [toast.type, toast.message]), [
            ["success", "corrections_saved_restarted{\"number\":2}"],
            ["info", "corrections_saved_unchanged{\"number\":3}"],
        ]);
    });

    it("says that the phase restarted, or that it was already restarted", async () => {
        const dashboard = await createDashboard();
        dashboard.vm.afterPhaseRestart({ restarted: true, alreadyRestarted: false, phaseNumber: 2 });
        dashboard.vm.afterPhaseRestart({ restarted: false, alreadyRestarted: true, phaseNumber: 2 });
        dashboard.vm.afterPhaseRestart(null);
        assert.deepEqual(dashboard.toasts.map(toast => [toast.type, toast.message]), [
            ["success", "dashboard_phase_restarted_toast{\"number\":2}"],
            ["warning", "dashboard_phase_already_restarted_toast{\"number\":2}"],
        ]);
    });

    it("reads the activity again once it is finished, so the Corrections tab follows", async () => {
        const dashboard = await createDashboard();
        await dashboard.vm.endActivity();
        assert.deepEqual(dashboard.posts, [`/activities/${SESSION_ID}/finish`]);
        assert.deepEqual(dashboard.followed, [["finished", SESSION_ID]]);
        assert.equal(dashboard.vm.isActivityFinished, true);
    });

    it("follows another dashboard's finish: no current phase, no more restarts (#1440)", async () => {
        const dashboard = await createDashboard();
        assert.equal(dashboard.vm.currentPhaseId(), 41);
        assert.equal(dashboard.vm.isActivityFinished, false);

        // ActivityStateService read the activity again on onActivityFinished.
        dashboard.state.descriptor = { ...dashboard.state.descriptor, status: "finished" };
        await dashboard.notify("onActivityResynced", { sessionId: SESSION_ID });

        assert.equal(dashboard.vm.isActivityFinished, true);
        assert.equal(dashboard.vm.currentPhaseId(), null);
        assert.equal(dashboard.vm.restartContext(), null);
        assert.deepEqual(dashboard.updated.map(([phaseId]) => phaseId), [40, 41]);
    });

    it("reads nothing when the finish failed", async () => {
        const dashboard = await createDashboard();
        dashboard.state.finishError = { status: 500 };
        const error = console.error;
        console.error = () => {};
        try {
            await dashboard.vm.endActivity();
        } finally {
            console.error = error;
        }
        assert.deepEqual(dashboard.followed, []);
    });

    it("keeps a team phase's message counts with its data", async () => {
        const dashboard = await createDashboard();
        const ActivityStateService = {
            getGroups:           async () => [],
            getChatMessageCount: async () => [{ chatRoomId: 3, userId: 1, messageCount: 2 }],
        };
        const vm = {};
        DashboardController.call(vm, { navigateTo() {}, $on() {}, $applyAsync: fn => fn() }, { id: "abc" },
            {}, { instant: key => key }, fn => fn(),
            { ...ActivityStateService, subscribeToActivityEvents: () => () => {}, registerListener() {} },
            { takeLaunchNotice: () => [] }, {}, {}, null, { innerWidth: 1920, document: { title: "" } }, null);
        vm.activityState = dashboard.state;
        const phaseData = await vm.loadDashboardPhaseData(41);
        assert.deepEqual(phaseData.chatMessageCount, [{ chatRoomId: 3, userId: 1, messageCount: 2 }]);
    });
});

describe("the activity controls' restart (#1423)", () => {
    function createControls({ context = { sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2 },
        result = { restarted: true, alreadyRestarted: false, phaseNumber: 2 } } = {}) {
        const directive = activityControlsDirective();
        const controller = directive.controller.at(-1);
        const opened = [];
        const restarted = [];
        const $scope = {
            $id:         1,
            $applyAsync: fn => fn(),
            parentCtrl:  {
                canRestartPhase:   () => context !== null,
                restartContext:    () => context,
                afterPhaseRestart: value => restarted.push(value),
            },
        };
        controller($scope, { open: async options => {
            opened.push(options);
            return result;
        } });
        return { $scope, opened, restarted, directive };
    }

    it("opens the restart dialog for the phase in progress and reports its result", async () => {
        const { $scope, opened, restarted, directive } = createControls();
        assert.equal($scope.hasCurrentPhase(), true);
        await $scope.restartPhase();
        assert.deepEqual(opened, [{ sessionId: SESSION_ID, phaseId: 41, phaseNumber: 2 }]);
        assert.deepEqual(restarted, [{ restarted: true, alreadyRestarted: false, phaseNumber: 2 }]);
        assert.equal($scope.restartOpen, false);
        assert.match(directive.template, /ng-click="restartPhase\(\)"/u);
        assert.match(directive.template, /btn btn-default btn-sm activity-restart-button/u);
        assert.deepEqual(directive.controller.slice(0, -1), ["$scope", "PhaseRestartDialogService"]);
    });

    it("opens nothing without a phase in progress, or while a dialog is open", async () => {
        const none = createControls({ context: null });
        assert.equal(none.$scope.hasCurrentPhase(), false);
        await none.$scope.restartPhase();
        assert.deepEqual(none.opened, []);

        const busy = createControls();
        busy.$scope.restartOpen = true;
        await busy.$scope.restartPhase();
        assert.deepEqual(busy.opened, []);
    });

    it("reports nothing when the dialog was cancelled", async () => {
        const { $scope, restarted } = createControls({ result: null });
        await $scope.restartPhase();
        assert.deepEqual(restarted, []);
    });
});
