// "Download my data" on the teacher's profile page (#1303, epic #1296). The
// teacher asks for one package with their cases and files, designs and
// activities, follows it while it is built, and downloads it for 7 days.
// A notice, always shown, says what the package holds and that activity
// documents carry participants' names and responses.
//
// The section reads the latest request when it opens and, while a package
// is built, asks again every TAKEOUT_POLL_INTERVAL_MS. A poll is scheduled
// only once the previous request settles, so polls never overlap, and none
// is left behind when the profile page closes.
//
// An administrator viewing the account sees the status, but the API refuses
// the request (IMPERSONATION_NOT_ALLOWED); the section says so.
//
// It lives in its own component so that ProfileController, which the top
// bar also runs on every page, polls nothing.

import { uiLanguageOf } from "../helpers/activity-dates.js";
import {
    formatTakeoutDate,
    formatTakeoutSize,
    TAKEOUT_POLL_INTERVAL_MS,
    TAKEOUT_STATE,
    takeoutErrorKey,
    takeoutState,
} from "../helpers/takeout.js";

const NOTICES = Object.freeze({
    impersonation: { type: "warning", key: "takeout_impersonation_not_allowed" },
    error:         { type: "danger", key: "takeout_request_error" },
});

const REQUEST_LABEL_KEYS = Object.freeze({
    [TAKEOUT_STATE.NONE]:    "takeout_request",
    [TAKEOUT_STATE.FAILED]:  "takeout_retry",
    [TAKEOUT_STATE.EXPIRED]: "takeout_request_new",
});

const REQUESTABLE_STATES = new Set(Object.keys(REQUEST_LABEL_KEYS));

// `now` is for tests; AngularJS injects the others.
export function TakeoutSectionController($scope, $timeout, $translate, TakeoutService,
    now = () => Date.now()) {
    const vm = this;
    let destroyed = false;
    let poll = null;
    let loadSequence = 0;
    const formatted = new Map();

    vm.request = null;
    vm.loading = false;
    vm.loadFailed = false;
    vm.requesting = false;
    vm.notice = null;

    vm.$onInit = function() {
        vm.load();
    };

    vm.$onDestroy = function() {
        destroyed = true;
        cancelPoll();
    };

    function cancelPoll() {
        if (poll) {
            $timeout.cancel(poll);
            poll = null;
        }
    }

    function isInProgress() {
        return takeoutState(vm.request, now()) === TAKEOUT_STATE.IN_PROGRESS;
    }

    function schedulePoll() {
        cancelPoll();
        if (destroyed || !isInProgress()) {
            return;
        }
        poll = $timeout(() => {
            poll = null;
            vm.load({ polling: true });
        }, TAKEOUT_POLL_INTERVAL_MS);
    }

    // Reads the latest request. A failed poll keeps the request shown and
    // polls again; a failed first read offers to try again.
    vm.load = async function({ polling = false } = {}) {
        const sequence = ++loadSequence;
        cancelPoll();
        if (!polling) {
            vm.loading = true;
        }
        vm.loadFailed = false;

        try {
            const request = await TakeoutService.getLatest();
            if (destroyed || sequence !== loadSequence) {
                return;
            }
            vm.request = request;
        } catch (error) {
            if (destroyed || sequence !== loadSequence) {
                return;
            }
            console.error("[takeoutSection] Could not read the takeout status.", error);
            if (!polling) {
                vm.loadFailed = true;
            }
        } finally {
            if (!destroyed && sequence === loadSequence) {
                vm.loading = false;
                schedulePoll();
                $scope.$applyAsync();
            }
        }
    };

    vm.state = function() {
        return takeoutState(vm.request, now());
    };

    vm.canRequest = function() {
        return !vm.loading && !vm.loadFailed && !vm.requesting
            && REQUESTABLE_STATES.has(vm.state());
    };

    // Asks for a package: the first one, again after a failure, or a new one
    // once the previous expired.
    vm.requestPackage = async function() {
        if (!vm.canRequest()) {
            return;
        }
        vm.requesting = true;
        vm.notice = null;
        // A status read in flight would otherwise overwrite the new request.
        loadSequence += 1;

        try {
            const { outcome, request } = await TakeoutService.requestPackage();
            if (destroyed) {
                return;
            }
            if (outcome === "impersonation") {
                vm.notice = NOTICES.impersonation;
                return;
            }
            vm.request = request;
        } catch (error) {
            if (destroyed) {
                return;
            }
            console.error("[takeoutSection] Could not request a takeout package.", error);
            vm.notice = NOTICES.error;
        } finally {
            if (!destroyed) {
                vm.requesting = false;
                schedulePoll();
                $scope.$applyAsync();
            }
        }
    };

    // The request button's label: "Request my data", "Request again" after
    // a failure, "Request a new package" once the previous one expired.
    vm.requestLabelKey = function() {
        return REQUEST_LABEL_KEYS[vm.state()] ?? REQUEST_LABEL_KEYS[TAKEOUT_STATE.NONE];
    };

    vm.errorKey = function() {
        return takeoutErrorKey(vm.request?.errorCode ?? null);
    };

    vm.downloadUrl = function() {
        return vm.request?.id === undefined || vm.request?.id === null
            ? ""
            : TakeoutService.downloadUrl(vm.request.id);
    };

    // The digest asks for these often: each value is formatted once per
    // value and UI language.
    function memo(kind, value, format) {
        const key = `${kind}|${value}|${uiLanguageOf($translate)}`;
        if (!formatted.has(key)) {
            formatted.set(key, format(value, uiLanguageOf($translate)));
        }
        return formatted.get(key);
    }

    vm.requestedAtText = function() {
        return memo("date", vm.request?.requestedAt ?? null, formatTakeoutDate);
    };

    vm.expiresAtText = function() {
        return memo("date", vm.request?.expiresAt ?? null, formatTakeoutDate);
    };

    vm.sizeText = function() {
        return memo("size", vm.request?.sizeBytes ?? null, formatTakeoutSize);
    };
}

export default {
    controller: [
        "$scope", "$timeout", "$translate", "TakeoutService", TakeoutSectionController,
    ],
    templateUrl: "/assets/static/views/teacher/fragments/takeout-section.template.html",
};
