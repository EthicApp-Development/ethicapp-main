// "Download my data" on the profile page (#1303): the section's controller
// with a fake TakeoutService and a fake $timeout, through every state of a
// request, its polling, the retry and the impersonation refusal.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { setImmediate } from "node:timers";
import { URL } from "node:url";

import takeoutSectionComponent from "../takeout-section.component.js";
import { TAKEOUT_POLL_INTERVAL_MS } from "../../helpers/takeout.js";

const TakeoutSectionController = takeoutSectionComponent.controller.at(-1);
const TEMPLATE_URL = "/assets/static/views/teacher/fragments/takeout-section.template.html";
const template = readFileSync(new URL(
    "../../../static/views/teacher/fragments/takeout-section.template.html",
    import.meta.url), "utf8");

const NOW = Date.parse("2026-12-19T12:00:00.000Z");

const flush = () => new Promise(resolve => setImmediate(resolve));

// Each $timeout is a poll, kept until the test fires it.
function fakeTimeout() {
    const timers = new Set();
    const $timeout = (callback, delay) => {
        const timer = { callback, delay };
        timers.add(timer);
        return timer;
    };
    $timeout.cancel = timer => timers.delete(timer);
    const fire = () => {
        const [timer] = timers;
        timers.delete(timer);
        timer.callback();
    };
    return { $timeout, timers, fire };
}

function takeout(overrides = {}) {
    return {
        id:           7,
        status:       "requested",
        requestedAt:  "2026-12-19T11:59:00.000Z",
        readyAt:      null,
        expiresAt:    null,
        sizeBytes:    null,
        errorCode:    null,
        downloadedAt: null,
        ...overrides,
    };
}

const READY = takeout({
    status:    "ready",
    readyAt:   "2026-12-19T12:00:00.000Z",
    expiresAt: "2026-12-26T12:00:00.000Z",
    sizeBytes: 12_345_678,
});

// `latest` are the answers of GET /takeout in order (the last one repeats);
// an Error is thrown. `request` answers POST /takeout likewise.
function createSection({ latest = [null], request = [], language = "en_US", now = () => NOW } = {}) {
    const latestResults = [...latest];
    const requestResults = [...request];
    const calls = { getLatest: 0, requestPackage: 0 };
    const next = (results) => {
        const result = results.length > 1 ? results.shift() : results[0];
        if (result instanceof Error) {
            throw result;
        }
        return result;
    };
    const service = {
        getLatest: async () => {
            calls.getLatest += 1;
            return next(latestResults);
        },
        requestPackage: async () => {
            calls.requestPackage += 1;
            return next(requestResults);
        },
        downloadUrl: id => `/takeout/${id}/download`,
    };
    const { $timeout, timers, fire } = fakeTimeout();
    const $scope = { $applyAsync() {} };
    const $translate = { use: () => language };
    const vm = new TakeoutSectionController($scope, $timeout, $translate, service, now);
    return { vm, calls, timers, fire };
}

async function init(section) {
    section.vm.$onInit();
    await flush();
    return section;
}

describe("takeout section component", () => {
    it("is a component with its own controller and the profile fragment", () => {
        assert.equal(takeoutSectionComponent.templateUrl, TEMPLATE_URL);
        assert.deepEqual(takeoutSectionComponent.controller.slice(0, -1),
            ["$scope", "$timeout", "$translate", "TakeoutService"]);
        assert.equal(takeoutSectionComponent.bindings, undefined);
    });

    it("always shows the notice about the package and participants' data", () => {
        for (const key of ["takeout_notice_contents", "takeout_notice_participants",
            "takeout_notice_responsibility", "takeout_notice_retention"]) {
            assert.match(template, new RegExp(`'${key}' \\| translate`, "u"));
        }
        assert.doesNotMatch(template, /ng-bind-html/u);
        assert.match(template, /role="status" aria-live="polite"/u);
    });

    // A Spanish date ends in "p. m." or "a. m.": a period after it would
    // read "p. m.." (#1296 live check). Each date follows a label instead.
    it("puts no period after a date, in either locale", () => {
        for (const binding of ["requestedAtText", "expiresAtText"]) {
            const after = new RegExp(`ng-bind="\\$ctrl\\.${binding}\\(\\)"></(?:span|strong)>([^<]*)`, "u");
            const [, text] = template.match(after);
            assert.doesNotMatch(text, /\./u, `the text after ${binding}`);
        }
        for (const language of ["es_CL", "en_US"]) {
            const strings = JSON.parse(readFileSync(new URL(
                `../../../locales/${language}.json`, import.meta.url), "utf8"));
            for (const key of ["takeout_requested_on", "takeout_available_until"]) {
                assert.match(strings[key], /:$/u, `${language} ${key}`);
            }
        }
    });

    it("uses small default buttons for its actions", () => {
        const actions = template.match(/<(?:button|a) [^>]*class="btn[^"]*"/gu);
        assert.ok(actions.length >= 3);
        for (const action of actions) {
            assert.match(action, /class="btn btn-default btn-sm"/u);
        }
    });
});

describe("takeout section without a request", () => {
    it("offers to request one and does not poll", async () => {
        const { vm, calls, timers } = await init(createSection({ latest: [null] }));

        assert.equal(calls.getLatest, 1);
        assert.equal(vm.loading, false);
        assert.equal(vm.state(), "none");
        assert.equal(vm.canRequest(), true);
        assert.equal(vm.requestLabelKey(), "takeout_request");
        assert.equal(timers.size, 0);
    });

    it("offers to read the status again when it could not", async () => {
        const { vm, calls } = await init(createSection({ latest: [new Error("down"), null] }));

        assert.equal(vm.loadFailed, true);
        assert.equal(vm.canRequest(), false);

        await vm.load();
        assert.equal(calls.getLatest, 2);
        assert.equal(vm.loadFailed, false);
        assert.equal(vm.state(), "none");
    });
});

describe("takeout section in progress", () => {
    it("polls while the package is built and stops once it is ready", async () => {
        const processing = takeout({ status: "processing" });
        const section = await init(createSection({ latest: [takeout(), processing, READY] }));
        const { vm, calls, timers, fire } = section;

        assert.equal(vm.state(), "in_progress");
        assert.equal(vm.canRequest(), false);
        assert.equal(timers.size, 1);
        assert.equal([...timers][0].delay, TAKEOUT_POLL_INTERVAL_MS);
        assert.match(vm.requestedAtText(), /December 19, 2026/u);

        fire();
        await flush();
        assert.equal(calls.getLatest, 2);
        assert.equal(vm.loading, false, "a poll does not show the loading text");
        assert.equal(vm.state(), "in_progress");
        assert.equal(timers.size, 1);

        fire();
        await flush();
        assert.equal(calls.getLatest, 3);
        assert.equal(vm.state(), "ready");
        assert.equal(timers.size, 0);
    });

    it("keeps polling after a failed poll", async () => {
        const section = await init(createSection({ latest: [takeout(), new Error("blip"), READY] }));
        const { vm, timers, fire } = section;

        fire();
        await flush();
        assert.equal(vm.loadFailed, false);
        assert.equal(vm.state(), "in_progress");
        assert.equal(timers.size, 1);

        fire();
        await flush();
        assert.equal(vm.state(), "ready");
    });

    it("stops polling when the page closes", async () => {
        const { vm, calls, timers } = await init(createSection({ latest: [takeout()] }));
        assert.equal(timers.size, 1);

        vm.$onDestroy();
        assert.equal(timers.size, 0);
        assert.equal(calls.getLatest, 1);
    });

    it("drops a status read that settles after the page closed", async () => {
        const section = createSection({ latest: [takeout()] });
        section.vm.$onInit();
        section.vm.$onDestroy();
        await flush();

        assert.equal(section.vm.request, null);
        assert.equal(section.timers.size, 0);
    });
});

describe("takeout section with a ready package", () => {
    it("links to the download with its size and expiry in the UI language", async () => {
        const { vm, timers } = await init(createSection({ latest: [READY] }));

        assert.equal(vm.state(), "ready");
        assert.equal(vm.canRequest(), false);
        assert.equal(vm.downloadUrl(), "/takeout/7/download");
        assert.equal(vm.sizeText(), "12.3 MB");
        assert.match(vm.expiresAtText(), /December 26, 2026/u);
        assert.equal(timers.size, 0);
    });

    it("formats in Spanish for a Spanish UI", async () => {
        const { vm } = await init(createSection({ latest: [READY], language: "es_CL" }));

        assert.equal(vm.sizeText(), "12,3 MB");
        assert.match(vm.expiresAtText(), /26 de diciembre de 2026/u);
    });

    it("reads as expired once its download period ends while the page is open", async () => {
        let nowMs = NOW;
        const { vm } = await init(createSection({ latest: [READY], now: () => nowMs }));
        assert.equal(vm.state(), "ready");

        nowMs = Date.parse(READY.expiresAt);
        assert.equal(vm.state(), "expired");
        assert.equal(vm.canRequest(), true);
        assert.equal(vm.requestLabelKey(), "takeout_request_new");
    });
});

describe("takeout section requests", () => {
    it("requests a package and follows it", async () => {
        const section = await init(createSection({
            latest:  [null, READY],
            request: [{ outcome: "created", request: takeout() }],
        }));
        const { vm, calls, timers, fire } = section;

        await vm.requestPackage();
        assert.equal(calls.requestPackage, 1);
        assert.equal(vm.requesting, false);
        assert.equal(vm.notice, null);
        assert.equal(vm.state(), "in_progress");
        assert.equal(timers.size, 1);

        fire();
        await flush();
        assert.equal(vm.state(), "ready");
    });

    it("follows the request already in progress", async () => {
        const { vm, timers } = await init(createSection({
            latest:  [takeout({ status: "expired" })],
            request: [{ outcome: "in_progress", request: takeout({ status: "processing" }) }],
        }));

        await vm.requestPackage();
        assert.equal(vm.state(), "in_progress");
        assert.equal(timers.size, 1);
    });

    it("does not send a second request while one is being sent", async () => {
        const { vm, calls } = await init(createSection({
            request: [{ outcome: "created", request: takeout() }],
        }));

        const first = vm.requestPackage();
        await vm.requestPackage();
        await first;
        assert.equal(calls.requestPackage, 1);
    });

    it("explains a failed package and requests it again", async () => {
        const failed = takeout({ status: "failed", errorCode: "PACKAGE_BUILD_FAILED" });
        const { vm, calls, timers } = await init(createSection({
            latest:  [failed],
            request: [{ outcome: "created", request: takeout() }],
        }));

        assert.equal(vm.state(), "failed");
        assert.equal(vm.errorKey(), "takeout_error_build_failed");
        assert.equal(vm.requestLabelKey(), "takeout_retry");
        assert.equal(timers.size, 0);

        await vm.requestPackage();
        assert.equal(calls.requestPackage, 1);
        assert.equal(vm.state(), "in_progress");
        assert.equal(timers.size, 1);
    });

    it("offers a new package once the previous one expired", async () => {
        const { vm } = await init(createSection({
            latest:  [takeout({ status: "expired" })],
            request: [{ outcome: "created", request: takeout() }],
        }));

        assert.equal(vm.state(), "expired");
        assert.equal(vm.requestLabelKey(), "takeout_request_new");

        await vm.requestPackage();
        assert.equal(vm.state(), "in_progress");
    });

    it("shows why an administrator viewing the account cannot request one", async () => {
        const { vm, timers } = await init(createSection({
            latest:  [READY],
            request: [{ outcome: "impersonation", request: null }],
        }));
        // The status stays readable; once the package expires, the request
        // is refused.
        assert.equal(vm.state(), "ready");
        vm.request = takeout({ status: "expired" });

        await vm.requestPackage();
        assert.deepEqual(vm.notice,
            { type: "warning", key: "takeout_impersonation_not_allowed" });
        assert.equal(vm.state(), "expired");
        assert.equal(timers.size, 0);
    });

    it("tells the teacher when the request could not be sent", async () => {
        const { vm } = await init(createSection({
            request: [new Error("server down")],
        }));

        await vm.requestPackage();
        assert.deepEqual(vm.notice, { type: "danger", key: "takeout_request_error" });
        assert.equal(vm.state(), "none");
        assert.equal(vm.canRequest(), true);
    });
});
