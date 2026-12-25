// The AngularJS design editor (epic #1321, #1329). It edits the design's
// `ethicapp-design/v2` document, `vm.design`, and beside it the column fields
// it shows, `vm.columns` (case, tags, language). Saving sends the document
// alone and the column fields apart (#1326). The server checks the document:
// a malformed one is refused (400 INVALID_DESIGN_DOCUMENT), and a well-formed
// one is saved with its completeness (#1325), which the editor reads back and
// shows on the phases and items it names. The editor computes no validity of
// its own; it keeps only the hints that help while typing (empty fields,
// group sizes, durations, service settings).
import {
    NEW_ITEM_TYPE,
    addItem,
    addPhase,
    canAddItem,
    canDuplicateItemAt,
    duplicateItemAt,
    duplicatePhaseAt,
    hasInvalidGroupSize,
    keepEarlierPreviousPhases,
    removeItemAt,
    removePhaseAt,
    updatePhaseMode,
} from "../../helpers/phase-edition-helpers.js";
import {
    designEditorSupport,
    designLayoutSignature,
    editorColumnsFromEntry,
    editorDocumentFromEntry,
} from "../../helpers/design-editor-document.js";
import {
    designErrorView,
    itemErrorsOf,
    phaseErrorsOf,
} from "../../helpers/design-error-view.js";
import { itemLimitReachedNote } from "../../helpers/item-type-limit-messages.js";
import { normalizeExternalServicesConfig } from "../../helpers/phase-external-services.js";
import {
    removeExternalService,
    showsExternalServicesSection,
    unlistedServiceIds,
} from "../../helpers/unlisted-external-services.js";
import {
    designSaveErrorMessageKey,
    invalidDesignDocumentErrors,
    isCaseNotAvailableError,
    isDesignCaseLockedError,
    isDesignChangedError,
    isMissingCaseInputsSaveError,
} from "../../helpers/design-save-errors.js";
import {
    CASE_INPUT_CHECK_DELAY_MS,
    caseAnalysisLabel,
    caseInputNoticesByPhase,
    caseInputsRequestKey,
} from "../../helpers/design-case-inputs.js";
import { designVideoWarnings } from "../../helpers/case-video-embeds.js";
import {
    hasInvalidPhaseDuration,
    isPhaseDurationEnabled,
    phaseDurationErrors,
    phaseDurationSwitch,
    plannedDesignDurationText,
} from "../../helpers/phase-duration.js";

export function DesignEditorController($scope, $translate, $timeout,
    $routeParams, DesignStateService, DesignCatalogService, CasesCatalogService,
    LanguageCatalogService, ExternalServicesCatalogService, toast, $rootScope) {

    const vm = this;
    vm.designId = 0;
    // The v2 document being edited.
    vm.design = null;
    // The design's column fields, saved beside the document.
    vm.columns = { caseId: null, tags: [], languageCode: undefined };
    // Whether this editor can edit the document (helpers/design-editor-document.js).
    vm.support = { editable: false, reasonKey: null };
    vm.loaded = false;
    // Whether activities use the design (epic #1364): its case and language
    // are then shown read-only, since activities read them from the design
    // and a save may not change them. The rest stays editable.
    vm.columnsLocked = false;
    // The language as last loaded or saved, restored when a save is refused
    // for changing it.
    let storedLanguageCode;
    // The design's content revision as last loaded or saved (#1438), null
    // while unknown. Every save sends it, and the server refuses the save
    // (409 DESIGN_CHANGED) when the design changed since, for instance by a
    // change carried from an activity. Only the load and the save's answer
    // set it: reading it again after a save could take in a change made
    // meanwhile.
    vm.contentRevision = null;
    // Set when a save was refused because the design changed elsewhere:
    // `{ contentRevision }`, the stored revision. The editor then offers to
    // reload the stored design, discarding its unsaved changes.
    vm.designChanged = null;
    // Whether a save is in flight (#1458). The Save button is disabled
    // meanwhile, and a second save returns without a request: it would send
    // the revision the first one is about to raise, and be refused as
    // DESIGN_CHANGED although nothing else changed the design.
    vm.saving = false;
    // Open phases, by phase key.
    vm.accordionState = {};
    vm.associatedCase = null;
    vm.externalServices = [];
    // The ids of every service the installation registers, usable now or not
    // (#1458); null until they load, and when they fail, so no enabled id is
    // called unlisted (#1413).
    let registeredServiceIds = null;
    vm.languages = [];

    // The server's completeness of the design as last saved (#1325): `complete`
    // and its errors, null while unknown. And the shape errors of the last
    // save, when the server refused it.
    vm.completeness = { complete: null, errors: null };
    vm.shapeErrors = [];
    vm.errorView = designErrorView([], null);
    vm.refusalView = designErrorView([], null);

    function refreshErrorViews() {
        vm.errorView = designErrorView(vm.completeness.errors, vm.design);
        vm.refusalView = designErrorView(vm.shapeErrors, vm.design);
    }

    // Errors follow their phases and items by key: the views are rebuilt
    // when phases or items are added, deleted or moved.
    $scope.$watch(() => designLayoutSignature(vm.design), refreshErrorViews);

    vm.setCompleteness = function(entry) {
        vm.completeness = {
            complete: typeof entry?.complete === "boolean" ? entry.complete : null,
            errors:   Array.isArray(entry?.completenessErrors) ? entry.completenessErrors : null,
        };
        refreshErrorViews();
    };

    vm.isCompletenessKnown = function() {
        return vm.completeness.complete !== null;
    };

    vm.phaseErrors = function(phase) {
        return phaseErrorsOf(vm.errorView, phase);
    };

    vm.itemErrors = function(item) {
        return itemErrorsOf(vm.errorView, item);
    };

    // The design's case videos (#787): null while the case is unknown, empty
    // when the design has no case. Questions can embed them, and embedded
    // videos the case does not hold are listed as warnings. Warnings do not
    // make the design incomplete: such a video still plays from its link.
    vm.caseVideos = null;
    vm.videoWarnings = [];
    $scope.$watch(
        () => designVideoWarnings(vm.design?.phases, vm.caseVideos),
        warnings => {
            vm.videoWarnings = warnings;
        },
        true
    );

    function caseVideosOf(caseObj) {
        return Array.isArray(caseObj?.videos) ? caseObj.videos : [];
    }

    // External service settings (#732). The design as last loaded or saved is
    // what the server compares against (#731); errors are tracked per phase
    // object, so they follow phases when they move.
    let storedDesign = null;
    const storedConfigurationsByService = new Map();
    const serviceSettingErrorCounts = new Map();
    const serverServiceErrors = new Map();
    const NO_SERVER_ERRORS = Object.freeze([]);

    // Case inputs (#1220): what the server's validator says the design's
    // services require from the case's analyses, shown next to each
    // service's configuration. The editor asks again, after a short pause,
    // whenever the case or a phase's services or settings change; it
    // computes nothing itself. Notices are kept per phase object, so they
    // follow phases when they move, and rebuilt only with a new answer.
    vm.caseServices = [];
    let caseInputNotices = new Map();
    let caseInputsTimer = null;
    let caseInputsSequence = 0;
    const NO_CASE_INPUTS = Object.freeze([]);

    vm.caseInputsFor = function(phase, serviceId) {
        return caseInputNotices.get(phase)?.[serviceId] || NO_CASE_INPUTS;
    };

    let lastCaseInputs = { inputs: [], phases: [] };

    vm.applyCaseInputs = function(inputs, phases = vm.design?.phases) {
        lastCaseInputs = { inputs, phases };
        const language = LanguageCatalogService.getCurrentUiLanguageCode();
        caseInputNotices = caseInputNoticesByPhase(inputs, phases,
            input => caseAnalysisLabel(input, vm.caseServices, language));
    };

    // The case and the phases' services, as the case inputs check reads them.
    function caseInputsSubject() {
        return vm.design ? { caseId: vm.columns.caseId, phases: vm.design.phases } : null;
    }

    vm.refreshCaseInputs = async function() {
        const sequence = ++caseInputsSequence;
        if (caseInputsRequestKey(caseInputsSubject()) === null) {
            vm.applyCaseInputs([]);
            return;
        }
        const phases = [...vm.design.phases];
        try {
            const result = await DesignCatalogService.checkCaseInputs(
                vm.designId,
                vm.design,
                vm.columns.caseId
            );
            if (sequence === caseInputsSequence) {
                vm.applyCaseInputs(result.inputs, phases);
            }
        } catch (error) {
            // The save checks again; the notices are only a preview.
            console.error("[DesignEditorController::refreshCaseInputs] Error.", error);
        } finally {
            $scope.$applyAsync();
        }
    };

    $scope.$watch(() => caseInputsRequestKey(caseInputsSubject()), (key) => {
        if (caseInputsTimer) {
            $timeout.cancel(caseInputsTimer);
        }
        if (key === null) {
            vm.applyCaseInputs([]);
            return;
        }
        caseInputsTimer = $timeout(() => vm.refreshCaseInputs(), CASE_INPUT_CHECK_DELAY_MS);
    });
    $scope.$on("$destroy", () => {
        if (caseInputsTimer) {
            $timeout.cancel(caseInputsTimer);
        }
        caseInputsSequence += 1;
    });

    // Whether activities use the design: GET /designs/:id says so, and the
    // list's `inUse` when the detail could not be read.
    function designInUse(detail, listed) {
        return detail ? detail.inUse === true : listed?.inUse === true;
    }

    // The design as the list has it (its tags) and as GET /designs/:id has
    // it (its completeness errors). Either may be missing. `reloadList` reads
    // the list again rather than the one already loaded.
    async function loadDesignEntries(designId, { reloadList = false } = {}) {
        const [listed, detail] = await Promise.all([
            DesignCatalogService.getDesignById(designId, reloadList),
            DesignCatalogService.getDesignDetail(designId).catch((error) => {
                console.error("[DesignEditorController::init] Could not load the completeness.",
                    error);
                return null;
            }),
        ]);
        return { listed, detail };
    }

    function contentRevisionOf(value) {
        return Number.isSafeInteger(value) && value >= 1 ? value : null;
    }

    vm.init = async function() {
        vm.languages = await LanguageCatalogService.getLanguages();

        if ($routeParams.id === undefined) {
            return;
        }
        const designId = Number($routeParams.id);
        vm.designId = designId;
        await loadStoredDesign(designId);
    };

    // Loads the stored design into the editor, replacing what it holds.
    async function loadStoredDesign(designId, { reloadList = false } = {}) {
        const { listed, detail } = await loadDesignEntries(designId, { reloadList });
        const entry = detail ?? listed;
        const designDocument = editorDocumentFromEntry(entry);
        if (designDocument === null) {
            console.error("[DesignEditorController::init] Design not found.");
            $scope.navigateTo("/error/404/2");
            return;
        }

        const fallbackLanguage =
            LanguageCatalogService.getDefaultLanguageCode(vm.languages, "en_US");
        vm.design = designDocument;
        vm.columns = editorColumnsFromEntry(entry, listed, fallbackLanguage);
        storedLanguageCode = vm.columns.languageCode;
        vm.columnsLocked = designInUse(detail, listed);
        // The list has no revision: without the detail, saves send none.
        vm.contentRevision = contentRevisionOf(detail?.contentRevision);
        vm.support = designEditorSupport(designDocument);
        vm.setCompleteness(detail ?? { complete: listed?.complete });
        vm.loaded = true;
        $scope.$applyAsync();
        // A design this editor cannot edit (not v2, or with items of a type
        // that is not available yet) is shown with the reason, not opened.
        if (!vm.support.editable) {
            return;
        }

        await DesignStateService.setDesign(designId, designDocument);
        vm.rememberStoredDesign();
        await vm.loadExternalServices();
        await vm.loadAssociatedCase();

        vm.initializeExternalServicesConfig();
        vm.initializeAccordionStates();
    }

    // After a save refused as DESIGN_CHANGED: the stored design replaces the
    // editor's, and its unsaved changes are lost.
    vm.reloadStoredDesign = async function() {
        if (!vm.designId) {
            return;
        }
        vm.designChanged = null;
        serverServiceErrors.clear();
        vm.shapeErrors = [];
        await loadStoredDesign(vm.designId, { reloadList: true });
        $scope.$applyAsync();
    };

    vm.loadExternalServices = async function() {
        const registered = ExternalServicesCatalogService.getRegisteredServiceIds()
            .catch((error) => {
                console.error("[DesignEditorController::loadExternalServices] "
                    + "Error loading the registered service ids.", error);
                return null;
            });
        try {
            // Phases offer the services that work on participant responses or group chats.
            vm.externalServices = await ExternalServicesCatalogService.getServices({
                scopes: ["response", "chat"],
            });
            // Case services name the analyses a case input needs (#1220).
            vm.caseServices = await ExternalServicesCatalogService.getServices({
                scopes: ["case"],
            }).catch(() => []);
            vm.applyCaseInputs(lastCaseInputs.inputs, lastCaseInputs.phases);
        } catch (error) {
            console.error("[DesignEditorController::loadExternalServices] Error loading external services.", error);
            vm.externalServices = [];
        } finally {
            registeredServiceIds = await registered;
            $scope.$applyAsync();
        }
    };

    vm.rememberStoredDesign = function() {
        storedDesign = vm.design ? JSON.parse(JSON.stringify(vm.design)) : null;
        storedConfigurationsByService.clear();
    };

    // This service's configurations in the stored design, one per phase.
    vm.storedConfigurationsFor = function(serviceId) {
        if (!storedConfigurationsByService.has(serviceId)) {
            const configurations = (storedDesign?.phases || [])
                .map(phase => phase?.externalServices?.configurations?.[serviceId])
                .filter(configuration => configuration && typeof configuration === "object");
            storedConfigurationsByService.set(serviceId, configurations);
        }
        return storedConfigurationsByService.get(serviceId);
    };

    vm.setServiceSettingErrors = function(phase, serviceId, count) {
        if (!serviceSettingErrorCounts.has(phase)) {
            serviceSettingErrorCounts.set(phase, new Map());
        }
        serviceSettingErrorCounts.get(phase).set(serviceId, count);
    };

    vm.hasServiceSettingErrors = function() {
        const phases = new Set(vm.design?.phases || []);
        for (const [phase, counts] of serviceSettingErrorCounts) {
            if (!phases.has(phase)) {
                continue;
            }
            for (const [serviceId, count] of counts) {
                if (count > 0 && vm.isExternalServiceEnabled(phase, serviceId)) {
                    return true;
                }
            }
        }
        return false;
    };

    vm.serverErrorsFor = function(phase, serviceId) {
        return serverServiceErrors.get(phase)?.[serviceId] || NO_SERVER_ERRORS;
    };

    // Field errors from a 400 INVALID_SERVICE_CONFIGURATION (#731).
    vm.applyServerServiceErrors = function(errors) {
        serverServiceErrors.clear();
        for (const error of errors || []) {
            const phase = vm.design?.phases?.[error.phaseIndex];
            if (!phase) {
                continue;
            }
            const byService = serverServiceErrors.get(phase) || {};
            byService[error.serviceId] = [...(byService[error.serviceId] || []), error];
            serverServiceErrors.set(phase, byService);
        }
    };

    function serviceTranslations(service) {
        const language = LanguageCatalogService.getCurrentUiLanguageCode();
        return service?.ui?.translations?.[language] || null;
    }

    vm.serviceLabel = function(service) {
        return serviceTranslations(service)?.label || service?.descriptor?.name || service?.id;
    };

    vm.serviceDescription = function(service) {
        return serviceTranslations(service)?.description || service?.description || "";
    };

    vm.serviceUsesLlm = function(service) {
        return service?.descriptor?.usesLlm === true;
    };

    // Service names, descriptions and settings follow the UI language (#745).
    const stopLanguageListener = $rootScope.$on("$translateChangeEnd", () => {
        if (vm.design && vm.support.editable) {
            vm.loadExternalServices();
        }
    });
    $scope.$on("$destroy", stopLanguageListener);

    vm.loadAssociatedCase = async function() {
        vm.associatedCase = null;
        vm.caseVideos = null;
        if (!vm.designId) {
            return;
        }
        try {
            const response = await CasesCatalogService.getCaseByDesignId(vm.designId);
            vm.associatedCase = response;
            vm.caseVideos = caseVideosOf(response);
            if (response && response.id) {
                vm.columns.caseId = response.id;
                vm.selectedCase = vm.formatCaseLabel(response);
            } else {
                vm.columns.caseId = null;
                vm.selectedCase = "";
            }
        } catch (error) {
            console.error("[DesignEditorController::loadAssociatedCase] Error loading associated case.", error);
            vm.columns.caseId = null;
            vm.selectedCase = "";
        } finally {
            $scope.$applyAsync();
        }
    };

    vm.selectCase = function(caseItem) {
        if (vm.columnsLocked) {
            return;
        }
        if (!caseItem) {
            vm.clearAssociatedCase();
            return;
        }
        vm.columns.caseId = caseItem.id;
        vm.associatedCase = caseItem;
        // Search results carry video ids only: the full case adds YouTube's
        // titles and durations for the video dialog.
        vm.caseVideos = Array.isArray(caseItem.videos) ? caseItem.videos : null;
        vm.loadSelectedCaseVideos(caseItem.id);
    };

    vm.loadSelectedCaseVideos = async function(caseId) {
        try {
            const fullCase = await CasesCatalogService.getCaseById(caseId);
            if (vm.columns.caseId === caseId) {
                vm.caseVideos = caseVideosOf(fullCase);
            }
        } catch (error) {
            console.error("[DesignEditorController::loadSelectedCaseVideos] Error.", error);
        } finally {
            $scope.$applyAsync();
        }
    };

    vm.clearAssociatedCase = function() {
        if (vm.columnsLocked) {
            return;
        }
        vm.columns.caseId = null;
        vm.associatedCase = null;
        vm.caseVideos = [];
    };

    vm.formatCaseLabel = function(caseItem) {
        if (!caseItem) {
            return "";
        }
        const hasAuthor = caseItem.authorFirstname || caseItem.authorLastname;
        if (hasAuthor) {
            return `${caseItem.title} (${caseItem.authorFirstname || ""} ${caseItem.authorLastname || ""})`.trim();
        }
        return caseItem.title;
    };

    // Every phase starts open; a phase keeps its state by key when it moves.
    vm.initializeAccordionStates = function() {
        for (const phase of vm.design?.phases || []) {
            if (!Object.hasOwn(vm.accordionState, phase.key)) {
                vm.accordionState[phase.key] = true;
            }
        }
    };

    vm.toggleAccordionState = function(phase, event) {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        vm.accordionState[phase.key] = !vm.accordionState[phase.key];
    };

    vm.initializeExternalServicesConfig = function() {
        for (const phase of vm.design?.phases || []) {
            normalizeExternalServicesConfig(phase);
        }
    };

    vm.isExternalServiceEnabled = function(phase, serviceId) {
        normalizeExternalServicesConfig(phase);
        return phase.externalServices.enabledServiceIds.includes(serviceId);
    };

    // Whether a service of the phase is enabled: the phase then offers the
    // picker of the items its agents receive.
    vm.hasEnabledExternalService = function(phase) {
        return vm.externalServices.some(service => vm.isExternalServiceEnabled(phase, service.id));
    };

    vm.setExternalServiceEnabled = function(phase, serviceId, enabled) {
        normalizeExternalServicesConfig(phase);
        const enabledServiceIds = phase.externalServices.enabledServiceIds;
        const index = enabledServiceIds.indexOf(serviceId);

        if (enabled && index === -1) {
            enabledServiceIds.push(serviceId);
        }
        if (!enabled && index !== -1) {
            enabledServiceIds.splice(index, 1);
        }
    };

    // Services the phase enables that this installation does not register
    // (#1413), listed after the catalog's services so the teacher can remove
    // them. The section shows for them even when the catalog is empty. A
    // registered service that is not usable now is neither shown nor dropped
    // (#1458): saving keeps it with its settings.
    vm.unlistedServiceIds = function(phase) {
        return unlistedServiceIds(phase, registeredServiceIds);
    };

    vm.showsExternalServices = function(phase) {
        return showsExternalServicesSection(phase, vm.externalServices, registeredServiceIds);
    };

    vm.removeUnlistedService = function(phase, serviceId) {
        removeExternalService(phase, serviceId);
    };

    // Phase durations (#1107): the "Set duration" switch, its hint while
    // typing, and the planned total of the phases that have one.
    vm.phaseDurationSwitch = phaseDurationSwitch;
    vm.isPhaseDurationEnabled = isPhaseDurationEnabled;
    vm.phaseDurationErrors = phaseDurationErrors;
    vm.plannedDurationText = function() {
        return plannedDesignDurationText(vm.design?.phases);
    };

    vm.updatePhaseMode = function(phase) {
        updatePhaseMode(phase);
    };

    vm.addPhase = function() {
        const phase = addPhase(vm.design);
        vm.accordionState[phase.key] = true;
    };

    vm.duplicatePhase = function(phaseIndex, event = null) {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        const source = vm.design.phases[phaseIndex];
        const copy = duplicatePhaseAt(vm.design, phaseIndex);
        if (copy) {
            vm.accordionState[copy.key] = vm.accordionState[source.key] !== false;
        }
    };

    vm.removePhase = function(phaseIndex) {
        const removed = removePhaseAt(vm.design, phaseIndex);
        if (removed) {
            delete vm.accordionState[removed.key];
        }
    };

    // Moving phases keeps in each phase only the previous phases that still
    // come before it.
    vm.handlePhaseMove = function() {
        keepEarlierPreviousPhases(vm.design);
    };

    // Items per phase by type (#1397, epic #1364, decision J): once a phase
    // holds the limit of a type, "Add question" and "Duplicate" are disabled
    // with a note that names the limit, and the helpers refuse to go past it.
    vm.itemLimitNote = itemLimitReachedNote(NEW_ITEM_TYPE);

    vm.canAddItem = function(phase) {
        return canAddItem(phase);
    };

    vm.canDuplicateItem = function(phase, itemIndex) {
        return canDuplicateItemAt(phase, itemIndex);
    };

    vm.addItemToPhase = function(phase) {
        addItem(phase);
    };

    vm.duplicateItem = function(phase, itemIndex) {
        duplicateItemAt(phase, itemIndex);
    };

    vm.removeItem = function(phase, itemIndex) {
        removeItemAt(phase, itemIndex);
    };

    function showToast(translationKey, { params, className, timeout }) {
        $scope.$applyAsync(() => {
            $translate(translationKey, params).then((message) => {
                toast.create({
                    timeout,
                    message,
                    className,
                    dismissible:       false,
                    containerClass:    "design-editor-toast-container",
                    defaultToastClass: "toast",
                    insertFromTop:     true,
                });
            });
        });
    }

    vm.showSaveErrorToast = function(translationKey) {
        showToast(translationKey, { className: "alert-danger", timeout: 5 * 1000 });
    };

    // The design's completeness as the server stored it with the save.
    vm.loadCompleteness = async function() {
        try {
            vm.setCompleteness(await DesignCatalogService.getDesignDetail(vm.designId));
        } catch (error) {
            console.error("[DesignEditorController::loadCompleteness] Error.", error);
            vm.setCompleteness(null);
        }
    };

    // Problems the server would refuse the document for, found while typing.
    function typingProblemKey() {
        if (vm.hasServiceSettingErrors()) {
            return "save_design_invalid_service_settings";
        }
        if (hasInvalidPhaseDuration(vm.design.phases)) {
            return "save_design_invalid_phase_duration";
        }
        if (hasInvalidGroupSize(vm.design.phases)) {
            return "save_design_invalid_group_size";
        }
        return null;
    }

    vm.saveDesign = async function() {
        if (!vm.design || !vm.support.editable || vm.saving) {
            return;
        }
        const problemKey = typingProblemKey();
        if (problemKey) {
            vm.showSaveErrorToast(problemKey);
            return;
        }

        vm.saving = true;
        try {
            await sendDesign();
        } finally {
            vm.saving = false;
            $scope.$applyAsync();
        }
    };

    // One save: the request with the revision of the latest answer, then the
    // completeness the server stored with it.
    async function sendDesign() {
        let saved;
        try {
            saved = await DesignCatalogService.updateDesign(vm.designId, vm.design, vm.columns,
                { expectedContentRevision: vm.contentRevision ?? undefined });
        } catch (error) {
            vm.handleSaveError(error);
            return;
        }

        vm.contentRevision = contentRevisionOf(saved?.contentRevision);
        vm.designChanged = null;
        serverServiceErrors.clear();
        vm.shapeErrors = [];
        storedLanguageCode = vm.columns.languageCode;
        vm.rememberStoredDesign();
        await vm.loadCompleteness();

        const errorCount = vm.errorView.count;
        if (vm.completeness.complete === false) {
            showToast("save_design_success_incomplete", {
                params:    { count: errorCount },
                className: "alert-warning",
                timeout:   5 * 1000,
            });
        } else {
            showToast("save_design_success", { timeout: 3 * 1000 });
        }
    }

    vm.handleSaveError = function(error) {
        $scope.$applyAsync(() => {
            if (error?.data?.code === "INVALID_SERVICE_CONFIGURATION") {
                vm.applyServerServiceErrors(error.data.errors);
            }
            if (isMissingCaseInputsSaveError(error)) {
                vm.applyCaseInputs(error.data.errors);
            }
            // The case can no longer be associated (#924): clear it, so the
            // teacher can pick another case or save without one.
            if (isCaseNotAvailableError(error)) {
                vm.clearAssociatedCase();
            }
            // The design was launched meanwhile (epic #1364): its case and
            // language go back to the stored ones, read-only.
            if (isDesignCaseLockedError(error)) {
                vm.lockColumns();
            }
            // The design changed since it was loaded (#1438): nothing was
            // saved, and the editor offers to reload the stored design.
            if (isDesignChangedError(error)) {
                vm.designChanged = {
                    contentRevision: contentRevisionOf(error.data.contentRevision),
                };
            }
            // The document is not a well-formed v2 document (#1325): the
            // summary lists why.
            vm.shapeErrors = invalidDesignDocumentErrors(error);
            refreshErrorViews();
        });
        vm.showSaveErrorToast(designSaveErrorMessageKey(error));
        console.error(error);
    };

    // Shows the stored case and language, read-only.
    vm.lockColumns = function() {
        vm.columnsLocked = true;
        vm.columns.languageCode = storedLanguageCode;
        vm.loadAssociatedCase();
    };

    vm.scrollToPhase = function(phaseKey) {
        const element = document.getElementById(`phase-${phaseKey}`);
        if (element) {
            element.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    };

    vm.ready = vm.init();
}
