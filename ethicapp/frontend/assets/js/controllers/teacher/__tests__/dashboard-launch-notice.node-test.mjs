// The dashboard's AI services launch notice (#1524, epic #1502): the
// services that will not run, read from the server each time the dashboard
// opens, so a reload shows them again; dismissed, they stay hidden until the
// page is left.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DashboardController } from "../dashboard.controller.js";

const NOTICE = Object.freeze([
    { id: "reviewer", ui: { translations: { en: { label: "Reviewer" } } } },
    { id: "tutor", ui: { translations: null } },
]);

// A dashboard for session `id`, whose launch notice resolves or rejects when
// the test says so. The controller initializes itself; its activity state
// never loads, since the notice does not wait for it.
function createDashboard({ id = "12" } = {}) {
    const requests = [];
    let settle;
    const ActivityCatalogService = {
        getLaunchNotice(sessionId) {
            requests.push(sessionId);
            return new Promise((resolve, reject) => {
                settle = { resolve, reject };
            });
        },
    };
    const $scope = {
        navigateTo() {},
        $on() {},
        $applyAsync: fn => fn(),
    };
    const ActivityStateService = {
        subscribeToActivityEvents: () => () => {},
        registerListener() {},
        unregisterListener() {},
        loadActivityState: () => new Promise(() => {}),
        getInstancedPhases: async () => [],
    };
    const LanguageCatalogService = { getCurrentUiLanguageCode: () => "en" };
    const $window = { innerWidth: 1366, document: { title: "EthicApp" } };
    const vm = {};
    DashboardController.call(vm, $scope, { id }, null,
        async key => key, null,
        ActivityStateService,
        ActivityCatalogService,
        { getDesignById: async () => ({ id: 7, phases: [] }) },
        { getCaseByDesignId: async () => null }, LanguageCatalogService, $window);

    const flush = () => new Promise(resolve => setImmediate(resolve));
    return {
        vm,
        requests,
        async answer(services) {
            settle.resolve(services);
            await flush();
        },
        async fail(error) {
            settle.reject(error);
            await flush();
        },
    };
}

describe("DashboardController launch notice", () => {
    it("reads the session's notice when it opens and shows it", async () => {
        const dashboard = createDashboard();
        assert.deepEqual(dashboard.requests, [12]);
        assert.deepEqual(dashboard.vm.servicesNotRunning, [], "nothing until the server answers");

        await dashboard.answer(NOTICE);

        assert.deepEqual(dashboard.vm.servicesNotRunning, NOTICE);
        assert.equal(dashboard.vm.serviceNotRunningName(NOTICE[0]), "Reviewer");
        assert.equal(dashboard.vm.serviceNotRunningName(NOTICE[1]), "tutor");
    });

    it("shows it again after a reload, which reads it again", async () => {
        for (let load = 0; load < 2; load += 1) {
            const dashboard = createDashboard();
            await dashboard.answer(NOTICE);
            assert.deepEqual(dashboard.vm.servicesNotRunning, NOTICE);
        }
    });

    it("shows none for an activity whose services all run or are turned off", async () => {
        const dashboard = createDashboard();

        await dashboard.answer([]);

        assert.deepEqual(dashboard.vm.servicesNotRunning, []);
    });

    it("hides the notice once dismissed", async () => {
        const dashboard = createDashboard();
        await dashboard.answer(NOTICE);

        dashboard.vm.dismissServicesNotRunning();

        assert.deepEqual(dashboard.vm.servicesNotRunning, []);
    });

    it("keeps it hidden when the teacher dismisses it before the server answers", async () => {
        const dashboard = createDashboard();

        dashboard.vm.dismissServicesNotRunning();
        await dashboard.answer(NOTICE);

        assert.deepEqual(dashboard.vm.servicesNotRunning, []);
    });

    it("shows none, and logs, when the read fails", async () => {
        const dashboard = createDashboard();
        const errors = [];
        const original = console.error;
        console.error = (...args) => errors.push(args);
        try {
            await dashboard.fail(Object.assign(new Error("500"), { status: 500 }));
        } finally {
            console.error = original;
        }

        assert.deepEqual(dashboard.vm.servicesNotRunning, []);
        assert.equal(errors.length, 1);
    });
});
