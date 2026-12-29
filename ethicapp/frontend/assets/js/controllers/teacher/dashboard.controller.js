import { buildPhaseState } from "../../helpers/dashboard-data-joiners.js";
import { phaseItems } from "../../helpers/dashboard-item-views.js";
import { phaseResponses } from "../../helpers/submitted-responses.js";
import {
    phaseEnabledServiceIds,
    serviceDisplayName,
} from "../../helpers/service-configuration-summary.js";
import { connectedStudentCount } from "../../helpers/activity-bar.js";
import { activityDocumentTitleKeeper } from "../../helpers/activity-title.js";
import {
    DEFAULT_DASHBOARD_TAB,
    aiServicesTurnedOff,
    currentPhaseIdOf,
    dashboardTab,
    defaultPhaseContextExpanded,
    defaultSelectedPhaseId,
    isOneColumnLayout,
    participantMatchCount,
    phaseResponseCounts,
    resolveSelectedPhaseId,
    selectedPhaseData,
    watchOneColumnLayout,
} from "../../helpers/activity-dashboard.js";
import {
    adjacentDetailRow,
    detailRows,
    detailSelection,
    findDetailRow,
} from "../../helpers/response-detail.js";
import { hiddenNamePhase, pseudonymNumberMap } from "../../helpers/hidden-names.js";
import { isSessionEvent } from "../../helpers/phase-clock-state.js";
import { isDeadlineAdvance, isRestart } from "../../helpers/phase-transition-sync.js";
import { lastPhaseDeadlineNotice, reachedDeadline } from "../../helpers/phase-deadline-notice.js";
import { isMissingCaseInputsError } from "../../helpers/design-case-inputs.js";
import { restartImpact } from "../../helpers/phase-restart.js";

const TOAST_CONTAINER = "activity-dashboard-toast-container";
const DEADLINE_TOAST_TIMEOUT_MS = 8000;
const MISSING_CASE_INPUTS_TOAST_TIMEOUT_MS = 12000;
const CORRECTION_TOAST_TIMEOUT_MS = 6000;

/*eslint func-style: ["error", "expression"]*/
export function DashboardController($scope, $routeParams, $http,
    $translate, $timeout,
    ActivityStateService, ActivityCatalogService, DesignCatalogService, CasesCatalogService,
    LanguageCatalogService, $window, toast, now = () => Date.now()) {

    const vm = this;

    // The activity's design as the designs list gives it (#1326): its document
    // under `design` and its row's fields. The design card reads it. The
    // dashboard reads `vm.designObj`, the design the activity runs: the
    // descriptor's snapshot of it (#1368), since a launched design can still
    // be edited, or else the listed document.
    vm.designEntry = null;
    vm.designObj = null;
    vm.associatedCase = null;
    vm.userList = [];
    vm.reachedLastPhase = false;
    vm.dashboardPhaseData = [];
    vm.dashboardPhaseUpdateState = new Map();

    // Two-column layout (#894, epic #892): the main tab, the phase selected
    // in the navigator (null until one is chosen), the participant search,
    // and the rail cards' open state. "This phase" starts collapsed to its
    // questions below 1600 px; "Activity" starts collapsed.
    vm.mainTab = DEFAULT_DASHBOARD_TAB;
    vm.selectedPhaseId = null;
    vm.participantQuery = "";
    vm.phaseContextExpanded = defaultPhaseContextExpanded($window.innerWidth);
    vm.activityCardExpanded = false;
    // True once the started phases are read, so the "start the activity"
    // notice does not flash while they load.
    vm.phaseDataLoaded = false;

    // One column below 1200 px (#895): the phases as pills above the main
    // tabs and the rail's cards as sections under the main column, "This
    // phase" and "AI services" collapsed. The layout follows the window
    // without a reload; the selected phase, tab and search stay as they are.
    vm.isOneColumn = isOneColumnLayout($window);
    vm.phaseSectionOpen = false;
    vm.servicesSectionOpen = false;
    const stopWatchingLayout = watchOneColumnLayout($window, isOneColumn => {
        $scope.$applyAsync(() => {
            vm.isOneColumn = isOneColumn;
        });
    });
    $scope.$on("$destroy", stopWatchingLayout);

    // The response detail panel (#896): what it shows (see
    // helpers/response-detail.js), or null while it is closed. It closes
    // when the teacher starts the next phase, selects another phase or
    // leaves the responses; nothing of it is kept.
    vm.detail = null;
    // Each phase's data as the panel shows it, worked out once per phase
    // data so the panel's bindings settle.
    const detailPhaseDataByPhase = new WeakMap();

    // "Hide names" (#897): while it is on, every student is shown by a
    // pseudonym (helpers/hidden-names.js). It always starts off and is not
    // remembered, so a reload turns it off; it only changes the display.
    // The pseudonym numbers are read when it is turned on, and again when a
    // student joins while it is on.
    vm.namesHidden = false;
    let pseudonymNumbers = new Map();
    // Grows with every set of numbers read, so the phases shown with hidden
    // names are worked out again.
    let pseudonymsVersion = 0;
    let pseudonymsRequest = 0;
    // Each phase's data as it shows with hidden names, worked out once per
    // phase data, numbers and language so the tables' bindings settle.
    const hiddenNamePhases = new WeakMap();

    // Services the design enables that will not run in this activity (#815),
    // read from the server each time the dashboard opens (#1524), so they
    // show after a reload too. Once the teacher dismisses them they stay
    // hidden until the page is left.
    vm.servicesNotRunning = [];
    let servicesNotRunningDismissed = false;

    // Titles the browser tab by the activity once the dashboard knows it.
    let documentTitle = null;

    // Grows each time the dashboard reads a change or a restart (epic #1414,
    // #1423), so the Design tab reads its history of changes again (#1444).
    vm.correctionsVersion = 0;

    // The notice for the last phase's deadline in a hard-mode activity
    // (#1116, helpers/phase-deadline-notice.js): null, or `{ key, phaseId,
    // endsAt }` while it shows. The deadline the server reported, and the
    // key of the notice the teacher closed.
    vm.lastPhaseDeadlineNotice = null;
    let reachedPhaseDeadline = null;
    let dismissedDeadlineNoticeKey = null;

    // A service's name in the UI language, or its id without one.
    vm.serviceNotRunningName = function(service) {
        return serviceDisplayName(service, LanguageCatalogService.getCurrentUiLanguageCode())
            || service?.id;
    };

    // Reads the services that will not run. A failed read shows none.
    vm.loadServicesNotRunning = async function() {
        const sessionId = vm.sessionId;
        try {
            const services = await ActivityCatalogService.getLaunchNotice(sessionId);
            $scope.$applyAsync(() => {
                if (!servicesNotRunningDismissed && sessionId === vm.sessionId) {
                    vm.servicesNotRunning = services;
                }
            });
        } catch (error) {
            console.error(
                "[DashboardController::loadServicesNotRunning] Cannot read the launch notice.",
                error);
        }
    };

    vm.dismissServicesNotRunning = function() {
        servicesNotRunningDismissed = true;
        vm.servicesNotRunning = [];
    };

    vm.hasAssociatedCaseTab = function() {
        return Boolean(vm.associatedCase);
    };

    vm.selectMainTab = function(tab) {
        vm.mainTab = dashboardTab(tab);
        if (vm.mainTab !== DEFAULT_DASHBOARD_TAB) {
            vm.closeResponseDetail();
        }
    };

    vm.isMainTabSelected = function(tab) {
        return vm.mainTab === tab;
    };

    // The phase in progress: none once the activity is finished (#1440).
    vm.currentPhaseId = function() {
        return currentPhaseIdOf(vm.activityState?.descriptor);
    };

    // Selects a started phase in the navigator: the rail's phase context and
    // the responses table follow it.
    vm.selectPhaseById = function(phaseId) {
        if (selectedPhaseData(vm.dashboardPhaseData, phaseId)) {
            if (Number(phaseId) !== Number(vm.selectedPhaseId)) {
                vm.closeResponseDetail();
            }
            vm.selectedPhaseId = phaseId;
        }
    };

    vm.selectPhaseTab = function(phaseData) {
        vm.selectPhaseById(phaseData?.descriptor?.id);
    };

    vm.isPhaseTabSelected = function(phaseData) {
        return vm.selectedPhaseId !== null
            && Number(phaseData?.descriptor?.id) === Number(vm.selectedPhaseId);
    };

    // The current phase, or the last one started; keeps a phase the teacher
    // selected while it is still listed.
    vm.selectDefaultProgressTab = function() {
        vm.selectedPhaseId = resolveSelectedPhaseId(vm.selectedPhaseId, vm.dashboardPhaseData,
            vm.currentPhaseId());
    };

    // The selected phase as the dashboard shows it: with hidden names while
    // the switch is on.
    vm.selectedPhase = function() {
        return vm.displayPhase(selectedPhaseData(vm.dashboardPhaseData, vm.selectedPhaseId));
    };

    const translateInstant = function(key, params) {
        return typeof $translate?.instant === "function" ? $translate.instant(key, params) : key;
    };

    const currentLanguage = function() {
        return typeof $translate?.use === "function" ? $translate.use() : "";
    };

    // A started phase's data as the tables and the panel show it: the phase
    // itself while names show; while they are hidden, a copy whose students
    // are named and ordered by pseudonym. The same object on every call
    // until the phase, the numbers or the language change.
    vm.displayPhase = function(phaseData) {
        if (!vm.namesHidden || !phaseData || typeof phaseData !== "object") {
            return phaseData;
        }
        const signature = `${pseudonymsVersion}|${currentLanguage()}`;
        const cached = hiddenNamePhases.get(phaseData);
        if (cached?.signature === signature) {
            return cached.phase;
        }
        const phase = hiddenNamePhase(phaseData, {
            numbers:   pseudonymNumbers,
            translate: translateInstant,
        });
        hiddenNamePhases.set(phaseData, { signature, phase });
        return phase;
    };

    // The students' numbers, for the Participants tab.
    vm.pseudonymNumbers = function() {
        return pseudonymNumbers;
    };

    // Reads the students' numbers; the server assigns one to every student
    // who has none yet. Only the latest read counts; a failed read keeps the
    // numbers already known.
    vm.loadPseudonyms = async function() {
        if (!vm.sessionId) {
            return;
        }
        const request = ++pseudonymsRequest;
        try {
            const pseudonyms = await ActivityStateService.getParticipantPseudonyms(vm.sessionId);
            $scope.$applyAsync(() => {
                if (request === pseudonymsRequest) {
                    pseudonymNumbers = pseudonymNumberMap(pseudonyms);
                    pseudonymsVersion += 1;
                }
            });
        } catch (error) {
            console.error("[DashboardController::loadPseudonyms] Cannot read the pseudonyms.",
                error);
        }
    };

    // The switch changed: the numbers are read again each time it turns on.
    vm.onNamesHiddenChange = function() {
        if (vm.namesHidden) {
            vm.loadPseudonyms();
        }
    };

    // The design's entry for the selected phase: its features, instructions
    // and external services.
    vm.selectedDesignPhase = function() {
        const phase = vm.selectedPhase();
        return phase ? vm.getDesignPhaseForDescriptor(phase.descriptor) : null;
    };

    vm.selectedPhaseServiceCount = function() {
        return phaseEnabledServiceIds(vm.selectedDesignPhase()).length;
    };

    vm.selectedPhaseHasServices = function() {
        return vm.selectedPhaseServiceCount() > 0;
    };

    // Launched with its AI services turned off (#970): the "AI services"
    // card says so instead of describing the phase's services.
    vm.aiServicesTurnedOff = function() {
        return aiServicesTurnedOff(vm.activityState?.descriptor);
    };

    vm.selectedPhaseCounts = function() {
        return phaseResponseCounts(vm.selectedPhase());
    };

    vm.selectedPhaseMatchCount = function() {
        return participantMatchCount(vm.selectedPhase(), vm.participantQuery);
    };

    vm.hasParticipantQuery = function() {
        return typeof vm.participantQuery === "string" && vm.participantQuery.trim() !== "";
    };

    vm.clearParticipantQuery = function() {
        vm.participantQuery = "";
    };

    vm.studentCount = function() {
        return connectedStudentCount(vm.userList);
    };

    vm.togglePhaseContext = function() {
        vm.phaseContextExpanded = !vm.phaseContextExpanded;
    };

    vm.toggleActivityCard = function() {
        vm.activityCardExpanded = !vm.activityCardExpanded;
    };

    vm.togglePhaseSection = function() {
        vm.phaseSectionOpen = !vm.phaseSectionOpen;
    };

    vm.toggleServicesSection = function() {
        vm.servicesSectionOpen = !vm.servicesSectionOpen;
    };

    vm.loadAssociatedCase = async function(designId) {
        if (!designId) {
            return null;
        }

        try {
            if (vm.designEntry?.associatedCase?.id) {
                const associatedCase = vm.designEntry.associatedCase;
                const hasDocumentPayload = associatedCase.pdfPath
                    || associatedCase.documentProcessing
                    || Array.isArray(associatedCase.representations)
                    || Array.isArray(associatedCase.renderedImages)
                    || associatedCase.documentRepresentation;

                if (hasDocumentPayload) {
                    return associatedCase;
                }

                return await CasesCatalogService.getCaseById(associatedCase.id);
            }

            return await CasesCatalogService.getCaseByDesignId(designId);
        } catch (error) {
            console.error("[DashboardController::loadAssociatedCase] Error loading associated case.", error);
            return null;
        }
    };

    // Opens the response detail panel on a row of a phase's table: a
    // student's answers, or a group's answers and chat. Each item shows
    // through its type's view (#1378), whatever the phase mixes. Another row
    // replaces the panel's content.
    vm.openResponseDetail = function(row, phaseData, options = {}) {
        const selection = detailSelection(row, phaseData, options);
        if (selection) {
            vm.detail = selection;
        }
    };

    vm.closeResponseDetail = function() {
        vm.detail = null;
    };

    vm.isResponseDetailOpen = function() {
        return vm.detail !== null && vm.detailRow() !== null;
    };

    // The phase the panel shows, while it is the selected one.
    const detailPhase = function() {
        const phase = vm.selectedPhase();
        return vm.detail && phase && Number(phase.descriptor?.id) === Number(vm.detail.phaseId)
            ? phase
            : null;
    };

    // The panel's row of the live table, so new answers show at once. The
    // whole table is searched: a row the participant search hides stays open.
    vm.detailRow = function() {
        return findDetailRow(detailPhase()?.state, vm.detail?.key);
    };

    vm.detailPhaseData = function() {
        const phase = detailPhase();
        if (!phase) {
            return null;
        }
        if (!detailPhaseDataByPhase.has(phase)) {
            detailPhaseDataByPhase.set(phase, vm.hydratePhaseDataForDetail(phase));
        }
        return detailPhaseDataByPhase.get(phase);
    };

    vm.detailCanUseLiveChat = function() {
        const phaseData = vm.detailPhaseData();
        return Boolean(phaseData) && vm.canUseLiveGroupChat(phaseData);
    };

    // The row before (-1) or after (1) the panel's, in the table's order.
    const adjacentRow = function(step) {
        const rows = detailRows(detailPhase(), vm.participantQuery);
        return adjacentDetailRow(rows, vm.detail?.key, step);
    };

    vm.detailHasAdjacent = function(step) {
        return adjacentRow(step) !== null;
    };

    vm.navigateResponseDetail = function(step) {
        const row = adjacentRow(step);
        if (row) {
            vm.openResponseDetail(row, detailPhase());
        }
    };

    // From a student's panel to the student's group, on its chat.
    vm.openGroupResponseDetail = function(group) {
        vm.openResponseDetail(group, detailPhase(), { initialTab: "chat" });
    };

    vm.canUseLiveGroupChat = function(phaseData) {
        const phaseDescriptor = phaseData?.descriptor;
        const currentPhaseId = vm.activityState?.descriptor?.currentPhase?.id;
        const activityStatus = vm.activityState?.descriptor?.status;
        const isFinishedStatus = activityStatus === "finished" || Number(activityStatus) === 3;

        return Boolean(vm.isChatEnabledForPhase(phaseDescriptor))
            && Number(phaseDescriptor?.id) === Number(currentPhaseId)
            && !isFinishedStatus;
    };

    // The design's phase of a started phase: by its key in the design
    // (#1374), or else by its number.
    vm.getDesignPhaseForDescriptor = function(phaseDescriptor) {
        const designPhases = vm.designObj?.phases || [];
        const phaseNumber = Number(phaseDescriptor?.number);
        const phaseKey = phaseDescriptor?.phaseKey;
        const byKey = typeof phaseKey === "string"
            ? designPhases.find(phase => phase?.key === phaseKey)
            : null;
        if (byKey) {
            return byKey;
        }

        return designPhases.find((phase, index) => {
            const designPhaseNumber = Number(phase?.number || index + 1);
            return designPhaseNumber === phaseNumber;
        }) || designPhases[phaseNumber - 1] || null;
    };

    vm.isChatEnabledForPhase = function(phaseDescriptor) {
        if (typeof phaseDescriptor?.chat === "boolean") {
            return phaseDescriptor.chat;
        }

        return vm.getDesignPhaseForDescriptor(phaseDescriptor)?.chat === true;
    };

    // A started phase's data as the response detail shows it: whether its
    // design phase has a chat. Its items come with it (`phaseData.items`).
    vm.hydratePhaseDataForDetail = function(phaseData) {
        const descriptor = phaseData?.descriptor;
        if (!descriptor) {
            return phaseData;
        }
        return {
            ...phaseData,
            items: Array.isArray(phaseData.items) ? phaseData.items : phaseItems(descriptor),
            descriptor: {
                ...descriptor,
                chat: vm.isChatEnabledForPhase(descriptor),
            },
        };
    };

    vm.init = async function () {
        let id = $routeParams.id;

        if (!id || isNaN(Number(id))) {
            $scope.navigateTo("/error/404/2");
            return; 
        }

        // Session Id for this instance
        vm.sessionId = Number(id);

        // The responses come first (#894).
        vm.mainTab = DEFAULT_DASHBOARD_TAB;

        vm.loadServicesNotRunning();

        // The browser tab shows the activity's name and description while
        // the dashboard is open (#973), and its own title again after.
        documentTitle = activityDocumentTitleKeeper($window.document);
        $scope.$on("$destroy", () => documentTitle.restore());

        // Keep the activity state service subscribed to state updates from the backend.
        const unsubscribeHandler = ActivityStateService.subscribeToActivityEvents(vm.sessionId);

        ActivityStateService.registerListener("onStudentJoined",
            vm.studentJoinHandler);
        ActivityStateService.registerListener("onResponseSubmitted",
            vm.defaultEventHandler);
        ActivityStateService.registerListener("onChatMessage",
            vm.defaultEventHandler);
        // Phase changes this dashboard did not start, the clock, and the
        // last phase's deadline (#1116).
        ActivityStateService.registerListener("onPhaseTransition",
            vm.phaseTransitionHandler);
        ActivityStateService.registerListener("onPhaseClock",
            vm.phaseClockHandler);
        ActivityStateService.registerListener("onPhaseDeadlineReached",
            vm.phaseDeadlineHandler);
        ActivityStateService.registerListener("onActivityResynced",
            vm.activityResyncHandler);
        // Corrections of items or instructions (epic #1414, #1423).
        ActivityStateService.registerListener("onItemsCorrected",
            vm.itemsCorrectedHandler);

        $scope.$on("$destroy", () => {
            ActivityStateService.unregisterListener("onStudentJoined",
                vm.studentJoinHandler
            );
            ActivityStateService.unregisterListener("onResponseSubmitted",
                vm.defaultEventHandler
            );
            ActivityStateService.unregisterListener("onChatMessage",
                vm.defaultEventHandler
            );
            ActivityStateService.unregisterListener("onPhaseTransition",
                vm.phaseTransitionHandler);
            ActivityStateService.unregisterListener("onPhaseClock",
                vm.phaseClockHandler);
            ActivityStateService.unregisterListener("onPhaseDeadlineReached",
                vm.phaseDeadlineHandler);
            ActivityStateService.unregisterListener("onActivityResynced",
                vm.activityResyncHandler);
            ActivityStateService.unregisterListener("onItemsCorrected",
                vm.itemsCorrectedHandler);

            // Stop ActivityStateService listening to events from the current session
            unsubscribeHandler();
        });

        vm.initializeDashboardState();
    };

    vm.setActivityTitle = function() {
        $translate('activity_details_dashboard_title').then((translation) => {
            vm.activityTitle = translation;
        }).catch((error) => {
            console.error('Translation error:', error);
        });
    };

    // Starts the next phase on the server (#906), which builds it from the
    // stored design in one transaction. Resolves to the phase the dashboard
    // should show: the new one, or, when another tab or request moved the
    // activity first (409), the phase it is at now. Null when there is none.
    vm.startNextPhase = async function () {
        const expectedPhaseNumber = vm.activityState.descriptor.currentPhase?.number ?? 0;

        let phaseId = null;
        try {
            const phase = await ActivityStateService.startNextPhase(vm.sessionId,
                expectedPhaseNumber);
            phaseId = phase.id;
        } catch (error) {
            // A service of the phase needs a case analysis that is not ready
            // (#1220): the phase did not start, and the teacher is told why.
            if (isMissingCaseInputsError(error)) {
                vm.showMissingCaseInputsToast(error.data);
                return null;
            }
            if (error?.status !== 409) {
                console.error("Error in startNextPhase:", error);
                return null;
            }
            console.warn("The activity moved on before this phase started; showing where it is.",
                error.data);
            phaseId = vm.activityState.descriptor.currentPhase?.id ?? null;
        }

        vm.isActivityFinished = vm.checkActivityFinished();
        $scope.$applyAsync(() => {
            vm.reachedLastPhase = vm.lastPhaseReached();
        });

        if (phaseId) {
            await vm.updateDashboardPhaseData(phaseId);
        }
        return phaseId;
    };

    vm.initializeDashboardState = async function() {
        try {
            // Load the entire activity state
            vm.activityState = await ActivityStateService.loadActivityState(vm.sessionId);
            vm.userList = vm.activityState?.users ?? [];
            documentTitle?.show(vm.activityState?.descriptor);
                    
            // Get the design of the activity
            vm.designEntry = await DesignCatalogService.getDesignById(vm.activityState.descriptor.designId)
                || {
                    design:    vm.activityState.descriptor.design,
                    id:        vm.activityState.descriptor.designId,
                    userOwned: true,
                };
            vm.designObj = vm.activityState.descriptor.design ?? vm.designEntry.design ?? null;
            vm.associatedCase = await vm.loadAssociatedCase(vm.activityState.descriptor.designId);
            vm.designEntry.associatedCase = vm.associatedCase;
    
            // Check if the activity is finished
            vm.isActivityFinished = vm.checkActivityFinished();
            vm.setActivityTitle();

            // Have we reached the last phase?
            vm.reachedLastPhase = vm.lastPhaseReached();
            vm.refreshDeadlineNotice();
    
            // Get phase instances
            const phaseInstances = await ActivityStateService.getInstancedPhases(vm.sessionId);
            
            // Initialize dashboard phase states using Promise.all for efficiency
            const phaseStatePromises = phaseInstances.map(async (phase) => {
                try {    
                    const phaseState = await vm.loadDashboardPhaseData(phase.id);
                    return phaseState;
                } catch (error) {
                    console.error(`Error loading state for phase ${phase.id}:`, error);
                    return null;
                }
            });
    
            // Wait for all phase states to be loaded
            const resolvedPhaseStates = await Promise.all(phaseStatePromises);

            $scope.$applyAsync(() => {
                vm.dashboardPhaseData = resolvedPhaseStates.filter(state => state !== null);
                vm.phaseDataLoaded = true;
                vm.selectDefaultProgressTab();
            });

        } catch (error) {
            console.error("Error during initializeDashboardState:", error);
        }
    };

    // Reads a phase's data again. `fresh` rebuilds its rows from scratch
    // instead of updating them in place: after a correction or a restart
    // (epic #1414) the items and their instances may have changed.
    vm.updateDashboardPhaseData = async (phaseId, { fresh = false } = {}) => {
        const updateKey = Number(phaseId);
        const updateState = vm.dashboardPhaseUpdateState.get(updateKey) || {
            inProgress: false,
            queued:     false,
            fresh:      false,
        };

        if (updateState.inProgress) {
            updateState.queued = true;
            updateState.fresh = updateState.fresh || fresh;
            vm.dashboardPhaseUpdateState.set(updateKey, updateState);
            return;
        }

        updateState.inProgress = true;
        updateState.queued = false;
        updateState.fresh = false;
        vm.dashboardPhaseUpdateState.set(updateKey, updateState);

        try {
            let phaseData = vm.dashboardPhaseData.find(pd => pd.descriptor.id == phaseId);

            if (!phaseData) {
                phaseData = await vm.loadDashboardPhaseData(phaseId);
                if (phaseData) {
                    $scope.$applyAsync(() => {
                        // A queued update may have loaded the phase too: the
                        // views track the phases by id, so keep one entry.
                        const loaded = vm.dashboardPhaseData
                            .findIndex(pd => Number(pd.descriptor.id) === Number(phaseId));
                        if (loaded >= 0) {
                            vm.dashboardPhaseData[loaded] = phaseData;
                        } else {
                            vm.dashboardPhaseData.push(phaseData);
                        }
                        vm.selectDefaultProgressTab();
                    });
                }
            }
            else {
                // Load the phase data partially, i.e., update the state, not
                // fully recreate it, unless a fresh read was asked for.
                const updatedData = await vm.loadDashboardPhaseData(phaseId,
                    fresh ? null : phaseData.state);
                if (updatedData) {
                    $scope.$applyAsync(() => {
                        const index = vm.dashboardPhaseData.findIndex(pd => pd.descriptor.id == phaseId);
                        vm.dashboardPhaseData[index] = updatedData;
                    });
                }
            }
        } catch(error) {
            console.error("Error updating dashboard phase state:", error);
        } finally {
            const latestUpdateState = vm.dashboardPhaseUpdateState.get(updateKey);
            if (latestUpdateState?.queued) {
                const queuedFresh = latestUpdateState.fresh === true;
                latestUpdateState.inProgress = false;
                latestUpdateState.queued = false;
                latestUpdateState.fresh = false;
                vm.dashboardPhaseUpdateState.set(updateKey, latestUpdateState);
                vm.updateDashboardPhaseData(phaseId, { fresh: queuedFresh });
                return;
            }

            vm.dashboardPhaseUpdateState.delete(updateKey);
        }
    };
    
    vm.loadDashboardPhaseData = async (phaseId, phaseState = null) => {
        try {
            if (phaseId === null || phaseId === undefined) {
                console.warn("[DashboardController::loadDashboardPhaseData] PhaseId is null or undefined. Skipping phase state load.");
                return;
            }

            const phaseDescriptor = vm.activityState.descriptor.phases.find(p => p.id == phaseId);
            if (!phaseDescriptor) throw new Error(`Phase descriptor not found for phaseId: ${phaseId}`);

            // The phase's items of any type, through the dashboard's item
            // views (#1378), and its responses by phase id.
            const items = phaseItems(phaseDescriptor);
            const responses = phaseResponses(vm.activityState.responses, phaseId);

            let [groups, chatMessageCount] = [null, null];
            if (phaseDescriptor.mode === "team") {
                [groups, chatMessageCount] = await Promise.all([
                    ActivityStateService.getGroups(phaseId),
                    ActivityStateService.getChatMessageCount(phaseId),
                ]);
            }

            const state = buildPhaseState({
                descriptor:    phaseDescriptor,
                items,
                responses,
                users:         vm.userList,
                groups,
                chatMessageCount,
                translate:     translateInstant,
                previousState: phaseState,
            });

            // The message counts stay with the phase: a restart's
            // confirmation counts what moves to the superseded run.
            return { descriptor: phaseDescriptor, items, state, chatMessageCount };
        } catch (error) {
            console.error(`Failed to load dashboard state for phaseId: ${phaseId}`, error);
            return null;
        }
    };

    // Finishes the activity. Once the server finished it, the activity is
    // read again (#1423), so everything bound to its descriptor follows at
    // once: the bar's status and the Design tab, which takes no more
    // changes. Its own `onActivityFinished` does not read it twice
    // (#1440); the other dashboards of the activity follow that event.
    vm.endActivity = function() {
        vm.lastPhaseDeadlineNotice = null;
        vm.isActivityFinished = true;
        return ActivityStateService.finishActivity(vm.sessionId)
            .catch(error => {
                console.error("Error ending activity:", error);
            });
    };

    vm.openActivityReports = function() {
        $scope.navigateTo(`/activities/${vm.sessionId}/reports`);
    };

    vm.studentJoinHandler = function () {
        if (!vm.activityState || vm.checkActivityFinished()) {
            return;
        }

        const users = Array.isArray(vm.activityState.users) ? vm.activityState.users : [];
        const currentPhaseId = vm?.activityState?.descriptor?.currentPhase?.id;

        $scope.$applyAsync(() => {
            vm.userList = users;
        });

        // While names are hidden, the student who joined gets a number.
        if (vm.namesHidden) {
            vm.loadPseudonyms();
        }

        if (currentPhaseId) {
            vm.updateDashboardPhaseData(currentPhaseId);
        }
    };

    vm.defaultEventHandler = function (data) {
        const phaseId = data?.phaseId || data?.response?.phaseId || vm?.activityState?.descriptor?.currentPhase?.id;
        if (!phaseId) {
            console.warn("Unable to resolve the phase to refresh");
            return;
        }
        vm.updateDashboardPhaseData(phaseId);
    };

    vm.activatePhaseTabById = function(phaseId, retryCount = 8) {
        const phaseIndex = vm.dashboardPhaseData.findIndex((phase) => phase?.descriptor?.id == phaseId);
        if (phaseIndex >= 0) {
            vm.selectPhaseTab(vm.dashboardPhaseData[phaseIndex]);
            return;
        }

        if (retryCount <= 0) {
            vm.selectPhaseById(defaultSelectedPhaseId(vm.dashboardPhaseData, vm.currentPhaseId()));
            return;
        }

        $timeout(() => vm.activatePhaseTabById(phaseId, retryCount - 1), 100);
    };

    // Starting the next phase always moves the view to it, on the responses
    // (#894), whoever started it. The call comes after an await, outside a
    // digest.
    vm.showAdvancedPhase = function(phaseId) {
        $scope.$applyAsync(() => {
            // The previous phase's chat closes for the students; the panel
            // closes with it (#896).
            vm.closeResponseDetail();
            vm.selectMainTab(DEFAULT_DASHBOARD_TAB);
            vm.activatePhaseTabById(phaseId || vm.currentPhaseId(), phaseId ? 8 : 0);
        });
    };

    $scope.$on("activity:phase-advanced", (event, data) => {
        vm.showAdvancedPhase(data?.phaseId);
    });

    // A phase this dashboard did not start began (#1116): the deadline
    // runner of a hard-mode activity, the teacher in another tab, or a
    // change found after a reconnect. ActivityStateService has read the
    // phases again and tells it once per phase. The dashboard moves to it as
    // for its own start; an advance by the deadline also shows a toast.
    vm.phaseTransitionHandler = async function(notice) {
        if (!isSessionEvent(notice, vm.sessionId) || !vm.activityState || !vm.designObj) {
            return;
        }
        if (isRestart(notice)) {
            await vm.phaseRestartHandler(notice);
            return;
        }

        vm.isActivityFinished = vm.checkActivityFinished();
        $scope.$applyAsync(() => {
            vm.reachedLastPhase = vm.lastPhaseReached();
        });

        await vm.updateDashboardPhaseData(notice.phaseId);
        vm.showAdvancedPhase(notice.phaseId);

        if (isDeadlineAdvance(notice)) {
            vm.showDeadlineAdvanceToast(notice.phaseNumber);
        }
    };

    // The design the activity runs is its snapshot, which corrections change
    // (epic #1414): the descriptor read again carries the corrected one.
    vm.refreshDesign = function() {
        const design = vm.activityState?.descriptor?.design;
        if (design && typeof design === "object") {
            vm.designObj = design;
        }
    };

    // The phase in progress restarted (epic #1414, #1423), from this
    // dashboard or another one: ActivityStateService has read the phases,
    // the descriptor and the responses again. The phase's rows are rebuilt
    // with its new item instances, chat rooms and message counts; the
    // detail panel of that phase closes, since its chat room closed. The
    // dashboard stays on the tab the teacher is on.
    vm.phaseRestartHandler = async function(notice) {
        vm.refreshDesign();
        if (vm.detail && Number(vm.detail.phaseId) === Number(notice.phaseId)) {
            $scope.$applyAsync(() => vm.closeResponseDetail());
        }
        await vm.updateDashboardPhaseData(notice.phaseId, { fresh: true });
        $scope.$applyAsync(() => {
            vm.correctionsVersion += 1;
            vm.refreshDeadlineNotice();
        });
    };

    // Items or instructions were corrected (epic #1414, #1423):
    // ActivityStateService has read the descriptor (with the corrected
    // snapshot) and the responses again. A started phase's rows are rebuilt
    // with the corrected texts; a phase not started (`phaseId` null) only
    // changed the snapshot.
    vm.itemsCorrectedHandler = async function(notice) {
        if (!isSessionEvent(notice, vm.sessionId) || !vm.activityState) {
            return;
        }
        $scope.$applyAsync(() => vm.refreshDesign());
        const phaseId = Number(notice.phaseId);
        if (Number.isInteger(phaseId) && phaseId > 0) {
            await vm.updateDashboardPhaseData(phaseId, { fresh: true });
        }
        $scope.$applyAsync(() => {
            vm.correctionsVersion += 1;
        });
    };

    // What a restart of a started phase moves to the superseded run, from
    // the data the dashboard has (helpers/phase-restart.js).
    vm.phaseImpact = function(phaseId) {
        const phaseData = selectedPhaseData(vm.dashboardPhaseData, phaseId);
        return restartImpact(phaseData, vm.activityState?.responses);
    };

    // The restart dialog's context (activity controls): the phase in
    // progress, or null when there is none or the activity is finished.
    vm.canRestartPhase = function() {
        const descriptor = vm.activityState?.descriptor;
        return Boolean(descriptor?.currentPhase?.id) && !vm.isActivityFinished
            && descriptor.status !== "finished" && descriptor.archived !== true;
    };

    vm.restartContext = function() {
        if (!vm.canRestartPhase()) {
            return null;
        }
        const current = vm.activityState.descriptor.currentPhase;
        return {
            sessionId:   vm.sessionId,
            phaseId:     Number(current.id),
            phaseNumber: Number(current.number),
            impact:      vm.phaseImpact(current.id),
        };
    };

    // The restart dialog closed after a restart, or after finding the phase
    // already restarted; either way the activity was read again.
    vm.afterPhaseRestart = function(result) {
        if (!result) {
            return;
        }
        const key = result.alreadyRestarted
            ? "dashboard_phase_already_restarted_toast"
            : "dashboard_phase_restarted_toast";
        vm.showCorrectionToast(key, { number: result.phaseNumber },
            result.alreadyRestarted ? "warning" : "success");
    };

    // A change dialog saved a change (components/activity-design, #1444):
    // the activity is read again now, without waiting for the socket event,
    // and the teacher is told, "no change" included.
    vm.afterCorrection = function(result) {
        if (!result) {
            return;
        }
        ActivityStateService.followCorrection(vm.sessionId, {
            phaseId:          result.phaseId,
            phaseNumber:      result.phaseNumber,
            restartedPhaseId: result.restarted ? result.phaseId : null,
        });
        vm.showCorrectionToast(result.savedKey, { number: result.phaseNumber },
            result.status === "unchanged" ? "info" : "success");
    };

    vm.showCorrectionToast = function(key, params, type) {
        if (typeof toast?.create !== "function") {
            return;
        }
        toast.create({
            containerClass: TOAST_CONTAINER,
            type,
            dismissible:    true,
            timeout:        CORRECTION_TOAST_TIMEOUT_MS,
            message:        translateInstant(key, params),
        });
    };

    vm.showMissingCaseInputsToast = function(refusal) {
        if (typeof toast?.create !== "function") {
            return;
        }
        toast.create({
            containerClass: TOAST_CONTAINER,
            type:           "danger",
            dismissible:    true,
            timeout:        MISSING_CASE_INPUTS_TOAST_TIMEOUT_MS,
            message:        translateInstant("dashboard_phase_missing_case_inputs_toast",
                { number: refusal?.phaseNumber ?? "" }),
        });
    };

    vm.showDeadlineAdvanceToast = function(phaseNumber) {
        if (typeof toast?.create !== "function") {
            return;
        }
        toast.create({
            containerClass: TOAST_CONTAINER,
            type:           "info",
            dismissible:    true,
            timeout:        DEADLINE_TOAST_TIMEOUT_MS,
            message:        translateInstant("dashboard_phase_deadline_advanced_toast",
                { number: phaseNumber }),
        });
    };

    // The clock changed (#1116): a new phase, "+1 min" or a read after a
    // reconnect. The dashboard's bar renders it (#1115); here it only
    // updates the last phase's notice.
    vm.phaseClockHandler = function(phaseClock) {
        if (!isSessionEvent(phaseClock, vm.sessionId)) {
            return;
        }
        $scope.$applyAsync(() => vm.refreshDeadlineNotice());
    };

    // The last phase of a hard-mode activity reached its deadline (#1116):
    // the activity stays open, and the notice invites the teacher to finish
    // it with the existing button.
    vm.phaseDeadlineHandler = function(event) {
        const reached = reachedDeadline(event, vm.phaseClock(), vm.sessionId);
        if (!reached) {
            return;
        }
        reachedPhaseDeadline = reached;
        $scope.$applyAsync(() => vm.refreshDeadlineNotice());
    };

    // The socket reconnected and ActivityStateService read the activity
    // again (#1116): the participants and every phase shown are rebuilt
    // from it.
    vm.activityResyncHandler = function(data) {
        if (!isSessionEvent(data, vm.sessionId) || !vm.activityState || !vm.designObj) {
            return;
        }
        vm.isActivityFinished = vm.checkActivityFinished();
        $scope.$applyAsync(() => {
            vm.refreshDesign();
            vm.userList = Array.isArray(vm.activityState.users) ? vm.activityState.users : [];
            vm.reachedLastPhase = vm.lastPhaseReached();
            vm.refreshDeadlineNotice();
        });
        vm.dashboardPhaseData.forEach((phaseData) => {
            vm.updateDashboardPhaseData(phaseData.descriptor.id);
        });
    };

    vm.phaseClock = function() {
        return typeof ActivityStateService?.getPhaseClock === "function"
            ? ActivityStateService.getPhaseClock(vm.sessionId)
            : null;
    };

    vm.refreshDeadlineNotice = function() {
        vm.lastPhaseDeadlineNotice = vm.isActivityFinished
            ? null
            : lastPhaseDeadlineNotice(vm.phaseClock(), {
                localNowMs:   now(),
                reached:      reachedPhaseDeadline,
                dismissedKey: dismissedDeadlineNoticeKey,
            });
    };

    vm.dismissLastPhaseDeadlineNotice = function() {
        dismissedDeadlineNoticeKey = vm.lastPhaseDeadlineNotice?.key ?? null;
        vm.lastPhaseDeadlineNotice = null;
    };

    vm.lastPhaseReached = function() {
        return vm.activityState?.descriptor.currentPhase !== null && 
            vm.activityState.descriptor.currentPhase.number == vm.designObj.phases.length;
    }

    vm.checkActivityFinished = function() {
        return vm.activityState.descriptor.status === "finished";        
    }

    vm.getUserCount = function(data) {
        return data.filter(user => !user.groupStatistics).length;
    };

    vm.init();
};
