import {
    chatTranscriptUrl,
    itemTypeLabelKey,
    responsesReportUrl,
} from "../../helpers/activity-report-downloads.js";
import { activityDashboardUrl } from "../../helpers/react-route-redirects.js";

// The activity reports page (#1375): once the teacher accepts the notice,
// one responses download per item type present in the activity, and the
// chat transcript. "Include replaced answers and closed rooms" (epic #1414,
// #1423) adds what phase restarts superseded to both; it starts off.
// "Back" returns to the page before, usually the activity's dashboard, or
// opens that dashboard, the React page under /teacher/ (#1535).
export function ActivityReportsController($scope, $routeParams, $window, ActivityReportsService) {
    const vm = this;

    vm.sessionId = Number($routeParams.session_id);
    vm.consentAccepted = false;
    vm.includeSuperseded = false;
    vm.itemTypes = [];
    vm.loading = false;
    vm.loadFailed = false;

    vm.isValidSession = function() {
        return Number.isInteger(vm.sessionId) && vm.sessionId > 0;
    };

    vm.itemTypeLabelKey = itemTypeLabelKey;

    vm.goBack = function() {
        if ($window.history.length > 1) {
            $window.history.back();
            return;
        }

        if (vm.isValidSession()) {
            $window.location.assign(activityDashboardUrl(vm.sessionId));
            return;
        }

        $scope.navigateTo("/activities");
    };

    vm.loadItemTypes = async function() {
        if (!vm.isValidSession()) {
            return;
        }
        vm.loading = true;
        vm.loadFailed = false;
        try {
            vm.itemTypes = await ActivityReportsService.listItemTypes(vm.sessionId);
        } catch {
            vm.itemTypes = [];
            vm.loadFailed = true;
        } finally {
            vm.loading = false;
            $scope.$applyAsync();
        }
    };

    vm.downloadResponses = function(itemType) {
        if (!vm.consentAccepted || !vm.isValidSession() || !vm.itemTypes.includes(itemType)) {
            return;
        }
        $window.open(responsesReportUrl(vm.sessionId, itemType,
            { includeSuperseded: vm.includeSuperseded === true }), "_blank", "noopener");
    };

    vm.downloadChatTranscript = function() {
        if (!vm.consentAccepted || !vm.isValidSession()) {
            return;
        }
        $window.open(chatTranscriptUrl(vm.sessionId,
            { includeSuperseded: vm.includeSuperseded === true }), "_blank", "noopener");
    };

    vm.loadItemTypes();
}
