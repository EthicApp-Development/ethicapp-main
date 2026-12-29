// The launch wizard's second step (#972, epic #965): the AI services check,
// the switch, the time mode (#1109), the previous descriptions, and the
// launch with its progress and errors in the action bar.
import assert from "node:assert/strict";
import console from "node:console";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import launchActivityStepComponent, {
    launchErrorKey,
} from "../launch-activity-step.component.js";
import { LaunchActivityError } from "../../services/activity-catalog.service.js";

// The controller is the last entry of the component's annotated array.
const LaunchActivityStepController = launchActivityStepComponent.controller.at(-1);

const template = readFileSync(new URL(
    "../../../static/views/teacher/fragments/launch-activity-step.template.html", import.meta.url), "utf8");

// A listed design (#1326): the document under `design`, the row's fields beside it.
const DESIGN = { id: 7, inUse: false, design: { title: "Privacidad", phases: [] } };

function httpError(status, data = {}) {
    return Object.assign(new Error(`HTTP ${status}`), { status, data });
}

function createStep({
    services = [{ phaseNumber: 1, serviceId: "tutor", canRun: true }],
    servicesError = null,
    valid = true,
    design = DESIGN,
    createActivity = async () => 41,
    activities = [],
    description = "",
    plannedDuration = undefined,
    registeredServiceIds = async () => ["tutor"],
} = {}) {
    const calls = { navigated: null, created: [], markedInUse: [], validChecks: 0 };
    const $scope = { $applyAsync() {} };
    const $rootScope = {
        $on: () => () => {},
        navigateTo: () => assert.fail("the dashboard is not an AngularJS route"),
    };
    const $timeout = fn => fn();
    const $window = {
        document: { getElementById: () => null },
        location: {
            assign(url) {
                calls.navigated = url;
            },
        },
    };

    const designs = {
        async getDesignAiServices(id) {
            assert.equal(id, 7);
            if (servicesError) {
                throw servicesError;
            }
            return services;
        },
        async isDesignValid() {
            calls.validChecks += 1;
            if (valid instanceof Error) {
                throw valid;
            }
            return valid;
        },
        async getDesignById() {
            return design;
        },
        markDesignInUse(id) {
            calls.markedInUse.push(id);
        },
    };
    const activityCatalog = {
        getActivities: () => activities,
        async createActivity(...args) {
            calls.created.push(args);
            return createActivity(...args);
        },
    };
    const externalServices = {
        getServices: async () => [{ id: "tutor", ui: { translations: { en_US: { label: "Tutor" } } } }],
        getRegisteredServiceIds: registeredServiceIds,
    };
    const languages = { getCurrentUiLanguageCode: () => "en_US" };

    const vm = new LaunchActivityStepController($scope, $rootScope, $timeout, $window,
        designs, activityCatalog, externalServices, languages);
    vm.designId = 7;
    vm.preview = { title: "Privacidad", phaseCount: 1, plannedDuration };
    vm.description = description;
    let backs = 0;
    vm.onBack = () => {
        backs += 1;
    };
    vm.$onInit();

    return { vm, calls, backs: () => backs };
}

describe("launch step, AI services", () => {
    it("checks the design's services and names them", async () => {
        const { vm } = createStep();
        assert.equal(vm.aiServices.state, "loading");
        assert.equal(vm.canLaunch(), false, "not while checking");

        await vm.ready;
        assert.equal(vm.aiServices.state, "all");
        assert.equal(vm.aiServices.runnable[0].name, "Tutor");
        assert.deepEqual(vm.aiServices.summary, { key: "launch_wizard_ai_summary_one", params: { count: 1 } });
    });

    it("marks the services the installation does not register, to label them by id (#1413)", async () => {
        const { vm } = createStep({
            services: [
                { phaseNumber: 1, serviceId: "tutor", canRun: true },
                { phaseNumber: 1, serviceId: "mock-chat-agent", canRun: false },
            ],
        });
        await vm.ready;

        assert.deepEqual(vm.aiServices.blocked.map(entry => [entry.serviceId, entry.name, entry.unlisted]),
            [["mock-chat-agent", null, true]]);
        assert.equal(vm.aiServices.hasUnlistedBlocked, true);
    });

    it("shows a registered service that cannot run as blocked, without advising its removal (#1458)",
        async () => {
            const { vm } = createStep({
                services: [
                    { phaseNumber: 1, serviceId: "tutor", canRun: true },
                    { phaseNumber: 2, serviceId: "polyadic-agent", canRun: false },
                ],
                registeredServiceIds: async () => ["tutor", "polyadic-agent"],
            });
            await vm.ready;

            assert.deepEqual(vm.aiServices.blocked.map(entry => [entry.serviceId, entry.unlisted]),
                [["polyadic-agent", false]]);
            assert.equal(vm.aiServices.hasUnlistedBlocked, false);
        });

    it("calls no service unlisted when the registered ids cannot be read (#1458)", async () => {
        const originalWarn = console.warn;
        console.warn = () => {};
        try {
            const { vm } = createStep({
                services: [{ phaseNumber: 1, serviceId: "mock-chat-agent", canRun: false }],
                registeredServiceIds: async () => {
                    throw new Error("offline");
                },
            });
            await vm.ready;

            assert.equal(vm.aiServices.blocked[0].unlisted, false);
            assert.equal(vm.aiServices.hasUnlistedBlocked, false);
        } finally {
            console.warn = originalWarn;
        }
    });

    it("turns the services off with the switch", async () => {
        const { vm } = createStep();
        await vm.ready;

        vm.aiServicesEnabled = false;
        vm.refreshAiServices();
        assert.equal(vm.aiServices.state, "off");
        assert.equal(vm.aiServices.summary.key, "launch_wizard_ai_summary_none");
    });

    it("shows nothing about AI services for a design without them", async () => {
        const { vm } = createStep({ services: [] });
        await vm.ready;
        assert.equal(vm.showsAiServices(), false);

        vm.preview = { ...vm.preview, usesAiServices: true };
        assert.equal(vm.showsAiServices(), true);

        assert.match(template, /class="launch-wizard-card launch-step-ai"[^>]*ng-if="\$ctrl\.showsAiServices\(\)"/u);
        assert.match(template,
            /<span ng-if="\$ctrl\.showsAiServices\(\)">\{\{ \$ctrl\.aiServices\.summary\.key/u);
    });

    it("reports a failed check and lets the teacher launch", async () => {
        const { vm } = createStep({ servicesError: httpError(500), description: "Sección 1" });
        await vm.ready;
        assert.equal(vm.aiServices.state, "failed");
        assert.equal(vm.error, null);
        assert.equal(vm.canLaunch(), true);
    });

    it("says in the bar when the design can no longer be launched", async () => {
        const { vm } = createStep({ servicesError: httpError(404) });
        await vm.ready;
        assert.equal(vm.error, "launch_wizard_error_design_unavailable");
    });
});

describe("launch step, time mode (#1109)", () => {
    const THREE_OF_FOUR = { totalMinutes: 45, timedPhaseCount: 3, phaseCount: 4 };

    it("shows no time card for a design without durations, and sends no mode", async () => {
        for (const plannedDuration of [undefined, { totalMinutes: 0, timedPhaseCount: 0, phaseCount: 4 }]) {
            const { vm, calls } = createStep({ description: "Sección 3", plannedDuration });
            await vm.ready;
            assert.equal(vm.showsTimeMode(), false);

            await vm.launch();
            assert.equal(calls.created[0][2].timeMode, undefined, "the server stores none");
        }
    });

    it("shows the card with Soft preselected and the count of timed phases", async () => {
        const { vm } = createStep({ plannedDuration: THREE_OF_FOUR });
        await vm.ready;

        assert.equal(vm.showsTimeMode(), true);
        assert.equal(vm.timeMode, "soft");
        assert.deepEqual(vm.timeModeOptions.map(option => option.value), ["soft", "hard", "none"]);
        assert.deepEqual(vm.timeModeView.summary, {
            key:    "launch_wizard_time_phases_some",
            params: { minutes: 45, timed: 3, total: 4 },
        });
        assert.equal(vm.timeModeView.hasUntimedPhases, true, "it says the others run untimed");
    });

    it("launches with the chosen mode", async () => {
        for (const timeMode of [undefined, "hard", "none"]) {
            const { vm, calls } = createStep({ description: "Sección 3", plannedDuration: THREE_OF_FOUR });
            await vm.ready;
            if (timeMode) {
                vm.timeMode = timeMode;
            }

            await vm.launch();
            assert.deepEqual(calls.created[0][2], { aiServices: undefined, timeMode: timeMode ?? "soft" });
        }
    });

    it("follows the previewed design when the wizard changes it", async () => {
        const { vm } = createStep({ plannedDuration: THREE_OF_FOUR });
        await vm.ready;

        vm.preview = { ...vm.preview, plannedDuration: { totalMinutes: 0, timedPhaseCount: 0, phaseCount: 2 } };
        vm.$onChanges({ preview: { currentValue: vm.preview } });
        assert.equal(vm.showsTimeMode(), false);

        vm.preview = { ...vm.preview, plannedDuration: { totalMinutes: 20, timedPhaseCount: 2, phaseCount: 2 } };
        vm.$onChanges({ preview: { currentValue: vm.preview } });
        assert.equal(vm.showsTimeMode(), true);
        assert.equal(vm.timeModeView.summary.key, "launch_wizard_time_phases_all");
        assert.equal(vm.timeModeView.hasUntimedPhases, false);
    });

    it("draws the card only when shown, as radios bound to the mode", () => {
        assert.match(template,
            /<fieldset class="launch-wizard-card launch-step-time" ng-if="\$ctrl\.showsTimeMode\(\)"/u);
        assert.match(template, /<legend class="launch-step-time-title">\{\{ 'launch_wizard_time_title' \| translate \}\}<\/legend>/u);
        assert.match(template, /ng-repeat="option in \$ctrl\.timeModeOptions track by option\.value"/u);
        assert.match(template, /<input type="radio" name="launchTimeMode"\s+ng-model="\$ctrl\.timeMode"\s+ng-value="option\.value"/u);
        assert.match(template, /ng-if="\$ctrl\.timeModeView\.hasUntimedPhases"> \{\{ 'launch_wizard_time_untimed_note' \| translate \}\}/u);
    });
});

describe("launch step, description", () => {
    it("offers the previous descriptions and fills the field with one", async () => {
        const { vm } = createStep({
            activities: [
                { sessionId: 1, description: "Sección 1", time: "2026-10-01T00:00:00Z" },
                { sessionId: 2, description: "Sección 2", time: "2026-10-02T00:00:00Z" },
            ],
        });
        await vm.ready;

        assert.deepEqual(vm.previousDescriptions, ["Sección 2", "Sección 1"]);
        vm.useDescription("Sección 1");
        assert.equal(vm.description, "Sección 1");
        assert.equal(vm.isCurrentDescription("Sección 1"), true);
    });

    it("cannot launch with a blank description", async () => {
        const { vm, calls } = createStep({ description: "   " });
        await vm.ready;

        assert.equal(vm.canLaunch(), false);
        await vm.launch();
        assert.equal(calls.validChecks, 0);
        assert.deepEqual(calls.created, []);
    });

    it("previews the card with the design's title and the description", async () => {
        const { vm } = createStep({ description: "  Ética  · Sección 3 " });
        assert.deepEqual(vm.cardTitle(), { name: "Privacidad", description: "Ética · Sección 3" });
    });
});

describe("launch step, launch", () => {
    it("launches with the trimmed description and opens the dashboard", async () => {
        const { vm, calls } = createStep({ description: "  Sección 3 " });
        await vm.ready;

        const launching = vm.launch();
        assert.equal(vm.launching, true);
        assert.equal(vm.canLaunch(), false, "disabled while launching");
        await launching;

        assert.deepEqual(calls.created,
            [[DESIGN, "Sección 3", { aiServices: undefined, timeMode: undefined }]]);
        assert.deepEqual(calls.markedInUse, [7], "the listed design is marked in use");
        assert.equal(calls.navigated, "/teacher/activities/41", "the React dashboard");
        assert.equal(vm.launching, true, "it stays busy until the dashboard opens");
    });

    it("launches with aiServices false when the switch is off", async () => {
        const { vm, calls } = createStep({ description: "Sección 3" });
        await vm.ready;
        vm.aiServicesEnabled = false;
        vm.refreshAiServices();

        await vm.launch();
        assert.deepEqual(calls.created[0][2], { aiServices: false, timeMode: undefined });
    });

    it("shows an invalid design in the bar", async () => {
        const { vm, calls } = createStep({ description: "Sección 3", valid: false });
        await vm.ready;
        await vm.launch();

        assert.equal(vm.error, "faulty_design");
        assert.equal(vm.launching, false);
        assert.deepEqual(calls.created, []);
        assert.equal(calls.navigated, null);
    });

    it("shows a server error in the bar and lets the teacher try again", async () => {
        const { vm, calls } = createStep({
            description:    "Sección 3",
            createActivity: async () => {
                throw new LaunchActivityError("activity", httpError(500));
            },
        });
        await vm.ready;
        await vm.launch();

        assert.equal(vm.error, "launch_wizard_error_failed");
        assert.equal(vm.launching, false);
        assert.equal(vm.canLaunch(), true);
        assert.equal(calls.navigated, null);
    });

    it("goes back only while not launching", async () => {
        const { vm, backs } = createStep();
        vm.back();
        assert.equal(backs(), 1);
        vm.launching = true;
        vm.back();
        assert.equal(backs(), 1);
    });
});

describe("launchErrorKey", () => {
    it("names what went wrong", () => {
        assert.equal(launchErrorKey(new LaunchActivityError("session",
            httpError(400, { code: "ACTIVITY_DESCRIPTION_REQUIRED" }))), "launch_wizard_error_description_required");
        assert.equal(launchErrorKey(new LaunchActivityError("session", httpError(403))),
            "launch_wizard_error_not_allowed");
        assert.equal(launchErrorKey(new LaunchActivityError("activity", httpError(404))),
            "launch_wizard_error_design_unavailable");
        assert.equal(launchErrorKey(httpError(404)), "launch_wizard_error_design_unavailable");
        assert.equal(launchErrorKey(new LaunchActivityError("session", httpError(500))),
            "launch_wizard_error_failed");
        assert.equal(launchErrorKey(new Error("offline")), "launch_wizard_error_failed");
    });

    it("says an incomplete design cannot be launched (#1325)", () => {
        assert.equal(launchErrorKey(new LaunchActivityError("activity",
            httpError(409, { code: "DESIGN_INCOMPLETE" }))), "launch_wizard_error_design_incomplete");
        assert.equal(launchErrorKey(new LaunchActivityError("activity", httpError(409))),
            "launch_wizard_error_failed");
    });

    it("says the session was already launched with another design (epic #1364)", () => {
        assert.equal(launchErrorKey(new LaunchActivityError("activity",
            httpError(409, { code: "SESSION_ALREADY_LAUNCHED" }))), "launch_wizard_error_session_launched");
    });

    it("says a design that is not available yet cannot be launched (#1331)", () => {
        assert.equal(launchErrorKey(new LaunchActivityError("activity",
            httpError(409, { code: "ITEM_TYPE_NOT_AVAILABLE", itemTypes: ["rankable-list"] }))),
        "launch_wizard_error_item_type_unavailable");
    });
});

describe("launch step template", () => {
    it("launches from the action bar, disabled while it cannot, with its progress", () => {
        assert.match(template, /<form name="launchActivityForm" class="launch-step" ng-submit="\$ctrl\.launch\(\)" novalidate>/);
        assert.match(template, /<button type="submit" class="btn btn-primary launch-wizard-action" ng-disabled="!\$ctrl\.canLaunch\(\)">/);
        assert.match(template, /\{\{ 'preparing_dashboard' \| translate \}\}/);
    });

    it("shows errors in the action bar", () => {
        assert.match(template, /<span class="launch-wizard-actions-error" role="alert" ng-if="\$ctrl\.error">/);
    });

    it("draws the AI services switch as an accessible switch", () => {
        assert.match(template, /<input type="checkbox" role="switch" class="launch-step-switch"/);
        assert.match(template, /ng-model="\$ctrl\.aiServicesEnabled"/);
    });

    it("reuses today's notice for services that cannot run", () => {
        assert.match(template, /'activity_services_not_running_text' \| translate/);
    });

    it("labels an unlisted service by id with the editor's note, and says its owner can remove it (#1413)", () => {
        assert.match(template,
            /ng-if="!service\.name && service\.unlisted">\{\{ service\.serviceId \}\} <span class="text-muted">\(\{\{ 'external_services_unlisted_note' \| translate \}\}\)/u);
        assert.match(template,
            /ng-if="\$ctrl\.aiServices\.hasUnlistedBlocked">\{\{ 'launch_wizard_ai_unlisted_remove' \| translate \}\}/u);
    });
});
