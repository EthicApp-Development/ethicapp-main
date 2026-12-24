// The dashboard's "Corrections" tab (epic #1414, #1423). It lists every phase
// of the design the activity runs (its snapshot) with where it stands: the
// selected phase's instructions and items, each item with its revision once
// corrected, and the actions that correct them:
//
// - "Correct" on an item (services/item-correction-dialog.service.js): its
//   texts at any time, its structural fields in the phase in progress (with a
//   restart) or a later one;
// - "Edit instructions" on the phase in progress or a later one
//   (services/phase-instructions-dialog.service.js);
// - "Edit questions" on the phase in progress or a later one
//   (services/phase-items-dialog.service.js): add, remove and reorder.
//
// Below them, the history of corrections (GET /activities/:sid/corrections,
// wave 4 contract 25), read when the tab opens, after each correction and
// whenever the dashboard says the activity changed (`version`).
//
// Phases not started yet can be chosen here, unlike in the phase navigator,
// since a later phase is corrected before it starts. The restart of the
// phase in progress without a correction is in the activity controls.

import {
    correctionHistoryEntries,
    correctionPhaseRows,
    defaultCorrectionPhaseNumber,
} from "../helpers/activity-corrections-view.js";
import {
    PHASE_STATUS,
    activityTakesCorrections,
    structureEditable,
} from "../helpers/item-corrections.js";
import { createActivityDateFormatter, uiLanguageOf } from "../helpers/activity-dates.js";

function ActivityCorrectionsController($scope, $rootScope, $translate, ActivityStateService,
    ActivityCorrectionsService, ItemCorrectionDialogService, PhaseInstructionsDialogService,
    PhaseItemsDialogService) {
    const vm = this;
    let dates = null;
    let stopFollowingLanguage = null;

    vm.rows = [];
    vm.phaseNumber = null;
    // The row of the chosen phase, or null.
    vm.selected = null;
    vm.history = null;
    vm.historyEntries = [];
    vm.historyLoading = false;
    vm.historyFailed = false;
    vm.dialogOpen = false;
    let historyRequest = 0;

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

    function selectRow(number) {
        vm.phaseNumber = number;
        vm.selected = vm.rows.find(row => row.number === number) ?? null;
    }

    function refreshRows() {
        vm.rows = correctionPhaseRows(design(), vm.descriptor);
        selectRow(vm.rows.some(row => row.number === vm.phaseNumber)
            ? vm.phaseNumber
            : defaultCorrectionPhaseNumber(vm.rows, vm.selectedPhaseId));
        vm.historyEntries = historyEntries();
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

    vm.$onInit = function() {
        refreshRows();
        vm.loadHistory();
        // The run block switches to the profile's language after it loads.
        stopFollowingLanguage = $rootScope?.$on?.("$translateChangeSuccess", () => {
            dates = null;
            vm.historyEntries = historyEntries();
        }) || null;
    };

    vm.$onDestroy = function() {
        stopFollowingLanguage?.();
        stopFollowingLanguage = null;
    };

    vm.$onChanges = function(changes) {
        if (changes.descriptor) {
            refreshRows();
        }
        if (changes.selectedPhaseId && !changes.selectedPhaseId.isFirstChange()) {
            const number = defaultCorrectionPhaseNumber(vm.rows, vm.selectedPhaseId);
            const selected = vm.rows.find(row => row.number === number);
            if (selected?.stageId !== null && selected?.stageId !== undefined) {
                selectRow(number);
            }
        }
        if (changes.version && !changes.version.isFirstChange()) {
            vm.loadHistory();
        }
    };

    vm.selectPhase = function(number) {
        selectRow(number);
    };

    vm.isSelected = function(row) {
        return row?.number === vm.phaseNumber;
    };

    vm.canCorrect = function() {
        return activityTakesCorrections(vm.descriptor) && !vm.dialogOpen;
    };

    vm.takesCorrections = function() {
        return activityTakesCorrections(vm.descriptor);
    };

    vm.canEditPhase = function(row) {
        return vm.canCorrect() && structureEditable(row?.status) && Boolean(row?.key);
    };

    vm.canCorrectItem = function(row, item) {
        if (!vm.canCorrect() || !item?.correctable || !row?.key || !item.key) {
            return false;
        }
        // A started phase's item is corrected through its instance.
        return row.status === PHASE_STATUS.PENDING || Number.isInteger(item.itemInstanceId);
    };

    function impactOf(row) {
        return row?.status === PHASE_STATUS.CURRENT
            ? vm.impactOf({ phaseId: row.stageId }) ?? null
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
                vm.onCorrected({ result });
                vm.loadHistory();
            }
        } finally {
            $scope.$applyAsync(() => {
                vm.dialogOpen = false;
            });
        }
    }

    vm.correctItem = function(row, item) {
        if (!vm.canCorrectItem(row, item)) {
            return Promise.resolve();
        }
        return openDialog(() => ItemCorrectionDialogService.open({
            sessionId:     vm.sessionId,
            designId:      vm.designId ?? null,
            phase:         row,
            item,
            snapshotItems: row.snapshotItems,
            designPhases:  design()?.phases ?? [],
            impact:        impactOf(row),
            phaseClock,
        }));
    };

    vm.editInstructions = function(row) {
        if (!vm.canEditPhase(row)) {
            return Promise.resolve();
        }
        return openDialog(() => PhaseInstructionsDialogService.open({
            sessionId:    vm.sessionId,
            designId:     vm.designId ?? null,
            phase:        row,
            designPhases: design()?.phases ?? [],
        }));
    };

    vm.editItems = function(row) {
        if (!vm.canEditPhase(row)) {
            return Promise.resolve();
        }
        return openDialog(() => PhaseItemsDialogService.open({
            sessionId:    vm.sessionId,
            designId:     vm.designId ?? null,
            phase:        row,
            designPhases: design()?.phases ?? [],
            impact:       impactOf(row),
            caseVideos:   vm.caseVideos ?? [],
            phaseClock,
        }));
    };

    // What the chosen phase takes, said once: nothing when the activity is
    // finished or archived, which the tab's banner says.
    vm.phaseHelpKey = function(row) {
        if (!row || !vm.takesCorrections()) {
            return null;
        }
        return `corrections_phase_help_${row.status}`;
    };

    vm.statusKey = function(row) {
        return `corrections_phase_status_${row?.status ?? PHASE_STATUS.PENDING}`;
    };
}

export default {
    bindings: {
        sessionId:       "<",
        // The activity's descriptor, with its design snapshot under `design`.
        descriptor:      "<",
        designId:        "<",
        // The phase selected in the dashboard's navigator.
        selectedPhaseId: "<",
        caseVideos:      "<",
        // Grows whenever the dashboard read a correction or a restart.
        version:         "<",
        // What a restart of the phase in progress moves: impactOf({ phaseId }).
        impactOf:        "&",
        // A correction was saved: onCorrected({ result }).
        onCorrected:     "&",
    },
    templateUrl: "/assets/static/views/teacher/fragments/activity-corrections.template.html",
    controller:  [
        "$scope", "$rootScope", "$translate", "ActivityStateService", "ActivityCorrectionsService",
        "ItemCorrectionDialogService", "PhaseInstructionsDialogService", "PhaseItemsDialogService",
        ActivityCorrectionsController,
    ],
};
