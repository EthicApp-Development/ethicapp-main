// The dashboard's "Design" tab (#1444, epic #1414): the design the activity
// runs (its snapshot), every phase listed with its parameters, instructions
// and items, read-only by default. While the activity takes changes, each
// element shows the action its capabilities allow
// (helpers/activity-design-view.js):
//
// - "Edit" on the instructions (services/phase-instructions-dialog.service.js);
// - "Edit" on an item (services/item-correction-dialog.service.js): its texts,
//   and its structure with a restart in the phase in progress or for a later
//   phase;
// - "Edit questions" (services/phase-items-dialog.service.js): add, remove
//   and reorder the phase's items.
//
// The dialogs keep their contexts and results; the dashboard is told of a
// saved change (`onChanged`) and reads the activity again, from this
// dashboard or from another one's event, and the new descriptor rebuilds the
// view. Nothing is changed here in place.
//
// At the end, a collapsed "Changes during the activity" section lists the
// history (GET /activities/:sid/corrections, wave 4 contract 25), read when
// it is first expanded and again whenever the dashboard says the activity
// changed (`version`).

import { activityDesignView } from "../helpers/activity-design-view.js";
import { correctionHistoryEntries } from "../helpers/activity-corrections-view.js";
import { PHASE_STATUS } from "../helpers/item-corrections.js";
import { createActivityDateFormatter, uiLanguageOf } from "../helpers/activity-dates.js";

function ActivityDesignController($scope, $rootScope, $translate, ActivityStateService,
    ActivityCorrectionsService, ItemCorrectionDialogService, PhaseInstructionsDialogService,
    PhaseItemsDialogService) {
    const vm = this;
    let dates = null;
    let stopFollowingLanguage = null;
    let historyRequest = 0;

    vm.view = { takesChanges: false, phases: [] };
    vm.dialogOpen = false;
    vm.historyOpen = false;
    vm.history = null;
    vm.historyEntries = [];
    vm.historyLoading = false;
    vm.historyFailed = false;

    function design() {
        return vm.descriptor?.design ?? null;
    }

    // The history's dates in the UI language, as the other teacher views
    // show them (helpers/activity-dates.js): "today, 10:01", "24 dic, 10:01",
    // with the full date and time for the hover title.
    function historyEntries() {
        if (!dates) {
            dates = createActivityDateFormatter({ uiLanguage: uiLanguageOf($translate) });
        }
        return correctionHistoryEntries(vm.history, design()).map(entry => ({
            ...entry,
            date: {
                label: dates.label(entry.time, { withTime: true }),
                full:  dates.full(entry.time),
            },
        }));
    }

    function refreshView() {
        vm.view = activityDesignView(design(), vm.descriptor);
        if (vm.history) {
            vm.historyEntries = historyEntries();
        }
    }

    vm.loadHistory = async function() {
        if (!vm.sessionId) {
            return;
        }
        const request = ++historyRequest;
        vm.historyLoading = true;
        const outcome = await ActivityCorrectionsService.readHistory(vm.sessionId);
        $scope.$applyAsync(() => {
            if (request !== historyRequest) {
                return;
            }
            vm.historyLoading = false;
            vm.historyFailed = !outcome.ok;
            if (outcome.ok) {
                vm.history = outcome.data;
                vm.historyEntries = historyEntries();
            }
        });
    };

    // Expands or collapses the history; it is read the first time it opens.
    vm.toggleHistory = function() {
        vm.historyOpen = !vm.historyOpen;
        if (vm.historyOpen && !vm.history && !vm.historyLoading) {
            return vm.loadHistory();
        }
        return Promise.resolve();
    };

    vm.$onInit = function() {
        refreshView();
        // The run block switches to the profile's language after it loads.
        stopFollowingLanguage = $rootScope?.$on?.("$translateChangeSuccess", () => {
            dates = null;
            if (vm.history) {
                vm.historyEntries = historyEntries();
            }
        }) || null;
    };

    vm.$onDestroy = function() {
        stopFollowingLanguage?.();
        stopFollowingLanguage = null;
    };

    vm.$onChanges = function(changes) {
        if (changes.descriptor && !changes.descriptor.isFirstChange()) {
            refreshView();
        }
        // Read again once read: an open section shows it at once, a
        // collapsed one when it opens.
        if (changes.version && !changes.version.isFirstChange()
            && (vm.history || vm.historyOpen)) {
            vm.loadHistory();
        }
    };

    function impactOf(phase) {
        return phase?.status === PHASE_STATUS.CURRENT
            ? vm.impactOf({ phaseId: phase.stageId }) ?? null
            : null;
    }

    // The activity's kept phase clock, which the phase events update.
    function phaseClock() {
        return typeof ActivityStateService?.getPhaseClock === "function"
            ? ActivityStateService.getPhaseClock(vm.sessionId)
            : null;
    }

    async function openDialog(open) {
        if (vm.dialogOpen) {
            return;
        }
        vm.dialogOpen = true;
        try {
            const result = await open();
            if (result) {
                vm.onChanged({ result });
            }
        } finally {
            $scope.$applyAsync(() => {
                vm.dialogOpen = false;
            });
        }
    }

    vm.editItem = function(phase, item) {
        if (!item?.capabilities?.text) {
            return Promise.resolve();
        }
        return openDialog(() => ItemCorrectionDialogService.open({
            sessionId:     vm.sessionId,
            designId:      vm.designId ?? null,
            phase,
            item,
            snapshotItems: phase.snapshotItems,
            designPhases:  design()?.phases ?? [],
            impact:        impactOf(phase),
            phaseClock,
        }));
    };

    vm.editInstructions = function(phase) {
        if (!phase?.capabilities?.instructions) {
            return Promise.resolve();
        }
        return openDialog(() => PhaseInstructionsDialogService.open({
            sessionId:    vm.sessionId,
            designId:     vm.designId ?? null,
            phase,
            designPhases: design()?.phases ?? [],
        }));
    };

    vm.editQuestions = function(phase) {
        if (!phase?.capabilities?.questions) {
            return Promise.resolve();
        }
        return openDialog(() => PhaseItemsDialogService.open({
            sessionId:    vm.sessionId,
            designId:     vm.designId ?? null,
            phase,
            designPhases: design()?.phases ?? [],
            impact:       impactOf(phase),
            caseVideos:   vm.caseVideos ?? [],
            phaseClock,
        }));
    };
}

export default {
    bindings: {
        sessionId:  "<",
        // The activity's descriptor, with its design snapshot under `design`.
        descriptor: "<",
        designId:   "<",
        caseVideos: "<",
        // Grows whenever the dashboard read a change or a restart.
        version:    "<",
        // What a restart of the phase in progress moves: impactOf({ phaseId }).
        impactOf:   "&",
        // A change was saved: onChanged({ result }).
        onChanged:  "&",
    },
    templateUrl: "/assets/static/views/teacher/fragments/activity-design.template.html",
    controller:  [
        "$scope", "$rootScope", "$translate", "ActivityStateService", "ActivityCorrectionsService",
        "ItemCorrectionDialogService", "PhaseInstructionsDialogService", "PhaseItemsDialogService",
        ActivityDesignController,
    ],
};
