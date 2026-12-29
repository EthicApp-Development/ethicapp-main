// The activity reports page (#1375, epic #1364): one responses download per
// item type present in the activity and the chat transcript, after the
// notice is accepted, and its texts in both locales. AngularJS services are
// fakes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { ActivityReportsController } from "../activity-reports.controller.js";
import { ActivityReportsService } from "../../../services/activity-reports.service.js";

const ASSETS = new URL("../../../../", import.meta.url);
const template = readFileSync(new URL("static/views/teacher/activity.reports.html", ASSETS), "utf8");
const locale = name => JSON.parse(readFileSync(new URL(`locales/${name}.json`, ASSETS), "utf8"));

function createPage({ sessionId = "12", listItemTypes = async () => ["semantic-differential"] } = {}) {
    const opened = [];
    const navigated = [];
    const calls = { lists: [], applies: 0 };
    const $scope = {
        navigateTo: path => navigated.push(path),
        $applyAsync: () => { calls.applies += 1; },
    };
    const $window = {
        history:  { length: 1, back: () => assert.fail("no history") },
        location: { assign: url => navigated.push(url) },
        open:     (...args) => opened.push(args),
    };
    const service = {
        listItemTypes: async id => {
            calls.lists.push(id);
            return listItemTypes(id);
        },
    };
    const vm = new ActivityReportsController($scope, { session_id: sessionId }, $window, service);
    return { vm, opened, navigated, calls };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

describe("ActivityReportsController (#1375)", () => {
    it("loads the activity's item types", async () => {
        const { vm, calls } = createPage({ listItemTypes: async () => ["semantic-differential", "rankable-list"] });
        assert.equal(vm.loading, true);
        await settle();

        assert.deepEqual(calls.lists, [12]);
        assert.deepEqual(vm.itemTypes, ["semantic-differential", "rankable-list"]);
        assert.equal(vm.loading, false);
        assert.equal(vm.loadFailed, false);
        assert.ok(calls.applies > 0);
    });

    it("downloads a responses report per item type and the transcript only after the notice is accepted", async () => {
        const { vm, opened } = createPage();
        await settle();

        vm.downloadResponses("semantic-differential");
        vm.downloadChatTranscript();
        assert.deepEqual(opened, []);

        vm.consentAccepted = true;
        vm.downloadResponses("semantic-differential");
        vm.downloadResponses("essay");
        vm.downloadChatTranscript();
        assert.deepEqual(opened, [
            ["/activity/12/full_report?item_type=semantic-differential", "_blank", "noopener"],
            ["/activity/12/chat_transcript", "_blank", "noopener"],
        ]);
    });

    it("includes replaced answers and closed rooms once the toggle is on (#1423)", async () => {
        const { vm, opened } = createPage();
        await settle();
        assert.equal(vm.includeSuperseded, false);

        vm.consentAccepted = true;
        vm.includeSuperseded = true;
        vm.downloadResponses("semantic-differential");
        vm.downloadChatTranscript();
        assert.deepEqual(opened, [
            ["/activity/12/full_report?item_type=semantic-differential&include_superseded=true",
                "_blank", "noopener"],
            ["/activity/12/chat_transcript?include_superseded=true", "_blank", "noopener"],
        ]);
        assert.match(template, /ng-model="arc\.includeSuperseded"/u);
    });

    it("shows the failure, and asks nothing for an invalid session", async () => {
        const failed = createPage({ listItemTypes: async () => { throw new Error("404"); } });
        await settle();
        assert.equal(failed.vm.loadFailed, true);
        assert.deepEqual(failed.vm.itemTypes, []);

        const invalid = createPage({ sessionId: "abc" });
        await settle();
        assert.deepEqual(invalid.calls.lists, []);
        invalid.vm.consentAccepted = true;
        invalid.vm.downloadChatTranscript();
        assert.deepEqual(invalid.opened, []);
        invalid.vm.goBack();
        assert.deepEqual(invalid.navigated, ["/activities"]);
    });

    it("goes back, or opens the activity's React dashboard without history (#1535)", () => {
        const opened = createPage();
        opened.vm.goBack();
        assert.deepEqual(opened.navigated, ["/teacher/activities/12"]);

        const backs = [];
        const $scope = { navigateTo: () => assert.fail("no route"), $applyAsync() {} };
        const $window = { history: { length: 3, back: () => backs.push("back") } };
        const vm = new ActivityReportsController($scope, { session_id: "12" }, $window,
            { listItemTypes: async () => [] });
        vm.goBack();
        assert.deepEqual(backs, ["back"]);
    });

    it("names each item type through a translation key", () => {
        const { vm } = createPage();
        assert.equal(vm.itemTypeLabelKey("semantic-differential"),
            "activity_reports_item_type_semantic_differential");
    });
});

describe("ActivityReportsService (#1375)", () => {
    it("reads the item types from GET /activity/:id/reports", async () => {
        const requested = [];
        const service = ActivityReportsService({
            get: async url => {
                requested.push(url);
                return { data: { sessionId: 12, itemTypes: ["semantic-differential"] } };
            },
        });
        assert.deepEqual(await service.listItemTypes(12), ["semantic-differential"]);
        assert.deepEqual(requested, ["/activity/12/reports"]);

        const failing = ActivityReportsService({ get: async () => { throw { status: 404 }; } });
        await assert.rejects(() => failing.listItemTypes(12));
    });
});

describe("the reports page template (#1375)", () => {
    it("lists one responses button per item type and the transcript button", () => {
        assert.match(template, /ng-repeat="itemType in arc\.itemTypes"[\s\S]*ng-click="arc\.downloadResponses\(itemType\)"/u);
        // The type's name is translated on its own: the translations escape
        // their parameters (sanitizeParameters), so a translated name passed
        // as one would show its accents as HTML entities.
        assert.match(template, /'activity_reports_responses_button' \| translate \}\}: \{\{ arc\.itemTypeLabelKey\(itemType\) \| translate \}\}/u);
        assert.doesNotMatch(template, /activity_reports_responses_button' \| translate:/u);
        assert.match(template, /ng-click="arc\.downloadChatTranscript\(\)"/u);
        assert.doesNotMatch(template, /downloadFullReport|answers_report_button/u);
    });

    it("has every text it uses in both locales, and calls people participants", () => {
        const keys = [...template.matchAll(/'([a-z0-9_]+)' \| translate/gu)].map(match => match[1]);
        keys.push("activity_reports_item_type_semantic_differential", "activity_reports_item_type_rankable_list",
            "activity_reports_item_type_other");
        for (const name of ["es_CL", "en_US"]) {
            const catalog = locale(name);
            for (const key of keys) {
                assert.equal(typeof catalog[key], "string", `${name} ${key}`);
            }
            assert.doesNotMatch(catalog.activity_reports_responses_button, /\{\{/u);
            const added = Object.entries(catalog).filter(([key]) => key.startsWith("activity_reports_"))
                .map(([, text]) => text).join(" ");
            assert.doesNotMatch(added, /\bstudents?\b|\bestudiantes?\b|\balumnos?\b/iu);
        }
    });
});
