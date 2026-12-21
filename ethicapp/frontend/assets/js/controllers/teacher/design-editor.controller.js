import designEditActions from "../../helpers/phase-edition-helpers.js";
import {
    columnsFromEditableDesign,
    documentFromEditableDesign,
    editableDesignFromEntry,
} from "../../helpers/design-editor-entry.js";
import * as phaseValidationHelpers from "../../helpers/phase-validation-helpers.js"
import accordionStateHelpers from "../../helpers/accordeon-state-helpers.js"
import { normalizeExternalServicesConfig } from "../../helpers/phase-external-services.js";
import {
    designSaveErrorMessageKey,
    isCaseNotAvailableError,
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
    phaseDurationSwitch,
    plannedDesignDurationText,
} from "../../helpers/phase-duration.js";

export function DesignEditorController($scope, $translate, $timeout,
    $routeParams, DesignStateService, DesignCatalogService, CasesCatalogService,
    LanguageCatalogService, ExternalServicesCatalogService, toast, $rootScope) {

    const vm = this;
    vm.designId = 0;
    vm.design = null;
    vm.accordionState = {};
    
    vm.validationErrors = {
        global: [], // Global design-related errors
        phases: {}, // Specific per-phase errors
    };
    vm.associatedCase = null;
    vm.externalServices = [];
    vm.languages = [];

    // The design's case videos (#787): null while the case is unknown, empty
    // when the design has no case. Questions can embed them, and embedded
    // videos the case does not hold are listed as warnings. Warnings do not
    // make the design invalid: such a video still plays from its link.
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

    vm.refreshCaseInputs = async function() {
        const sequence = ++caseInputsSequence;
        if (caseInputsRequestKey(vm.design) === null) {
            vm.applyCaseInputs([]);
            return;
        }
        const phases = [...vm.design.phases];
        try {
            const result = await DesignCatalogService.checkCaseInputs(
                vm.designId,
                documentFromEditableDesign(vm.design),
                vm.design.caseId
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

    $scope.$watch(() => caseInputsRequestKey(vm.design), (key) => {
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

    vm.init = async function() {
        vm.languages = await LanguageCatalogService.getLanguages();

        // Retrieve the design from the route path
        if ($routeParams.id !== undefined) {

            const designId = Number($routeParams.id);
            vm.designId = designId;

            // The editor edits a copy of the listed design's document with
            // the row's fields it shows (helpers/design-editor-entry.js).
            const designObj = editableDesignFromEntry(
                await DesignCatalogService.getDesignById(designId)
            );
            vm.design = designObj;

            if (designObj === null) {
                console.error("[DesignEditorController::init] Design not found.");
                $scope.navigateTo("/error/404/2");
                return;
            }

            vm.design.tags = Array.isArray(vm.design.tags) ? vm.design.tags : [];
            vm.design.languageCode = vm.design.languageCode ||
                LanguageCatalogService.getDefaultLanguageCode(vm.languages, "en_US");

            // Ensure the design is properly digested
            $scope.$applyAsync(() => {
                vm.design = designObj;
            });

            await DesignStateService.setDesign(designId, designObj);
            vm.rememberStoredDesign();
            await vm.loadExternalServices();
            await vm.loadAssociatedCase();

            vm.initializeExternalServicesConfig();
            vm.initializeAccordionStates();
        }
    };

    vm.loadExternalServices = async function() {
        try {
            // Phases offer the services that work on student responses or group chats.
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
        if (vm.design) {
            vm.design.valid = vm.isDesignValid();
        }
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
        if (vm.design) {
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
                vm.design.caseId = response.id;
                vm.selectedCase = vm.formatCaseLabel(response);
            } else {
                vm.design.caseId = null;
                vm.selectedCase = "";
            }
        } catch (error) {
            console.error("[DesignEditorController::loadAssociatedCase] Error loading associated case.", error);
            vm.design.caseId = null;
            vm.selectedCase = "";
        } finally {
            $scope.$applyAsync();
        }
    };

    vm.selectCase = function(caseItem) {
        if (!caseItem) {
            vm.clearAssociatedCase();
            return;
        }
        vm.design.caseId = caseItem.id;
        vm.associatedCase = caseItem;
        // Search results carry video ids only: the full case adds YouTube's
        // titles and durations for the video dialog.
        vm.caseVideos = Array.isArray(caseItem.videos) ? caseItem.videos : null;
        vm.loadSelectedCaseVideos(caseItem.id);
    };

    vm.loadSelectedCaseVideos = async function(caseId) {
        try {
            const fullCase = await CasesCatalogService.getCaseById(caseId);
            if (vm.design?.caseId === caseId) {
                vm.caseVideos = caseVideosOf(fullCase);
            }
        } catch (error) {
            console.error("[DesignEditorController::loadSelectedCaseVideos] Error.", error);
        } finally {
            $scope.$applyAsync();
        }
    };

    vm.clearAssociatedCase = function() {
        vm.design.caseId = null;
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

    vm.initializeAccordionStates = function () {
        vm.accordionState = {};
        try {
            vm.design.phases.forEach((_, index) => {
                vm.accordionState[index] = true;
            });
        } catch (error) {
            console.warn("The design does not appear to have any phases yet.");
        }
    };

    vm.toggleAccordionState = function (index, event) {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        vm.accordionState[index] = !vm.accordionState[index];
    };

    vm.initializePhases = function(design) {
        try {
            vm.design.phases.forEach(vm.initPhase);
        } catch (error) {
            console.warn("The current design is probably invalid.");
        }
    };

    vm.initializeExternalServicesConfig = function() {
        try {
            vm.design.phases.forEach(vm.initExternalServicesConfig);
        } catch (error) {
            console.warn("The current design does not have phases to initialize external services.");
        }
    };

    vm.initPhase = function(phase) {
        $scope.$applyAsync(() => {
            designEditActions.initPhase(phase);
            vm.initExternalServicesConfig(phase);
        });
    };    

    vm.initExternalServicesConfig = function(phase) {
        normalizeExternalServicesConfig(phase);
    };

    vm.isExternalServiceEnabled = function(phase, serviceId) {
        vm.initExternalServicesConfig(phase);
        return phase.externalServices.enabledServiceIds.includes(serviceId);
    };

    vm.setExternalServiceEnabled = function(phase, serviceId, enabled) {
        vm.initExternalServicesConfig(phase);
        const enabledServiceIds = phase.externalServices.enabledServiceIds;
        const index = enabledServiceIds.indexOf(serviceId);

        if (enabled && index === -1) {
            enabledServiceIds.push(serviceId);
        }
        if (!enabled && index !== -1) {
            enabledServiceIds.splice(index, 1);
        }
    };

    // Phase durations (#1107): the "Set duration" switch, and the planned
    // total of the phases that have one.
    vm.phaseDurationSwitch = phaseDurationSwitch;
    vm.isPhaseDurationEnabled = isPhaseDurationEnabled;
    vm.plannedDurationText = function() {
        return plannedDesignDurationText(vm.design?.phases);
    };

    vm.updatePhaseType = function(phase) {
        $scope.$applyAsync(() => {
            designEditActions.updatePhaseType(phase);
        });
    }

    vm.addPhase = function() { 
        const phase = designEditActions.buildBlankPhase(vm.design);
        $scope.$applyAsync(() => {
            designEditActions.addPhase(vm.design, phase);
            const numPhases = vm.design.phases.length;
            vm.accordionState[numPhases-1] = true;
        });
    };

    vm.addItemToPhase = function(phase) {
        const item = designEditActions.buildBlankItem(vm.design);
        // console.debug(`[vm.addItemToPhase] ${JSON.stringify(item)}`);
        $scope.$applyAsync(() => {
            designEditActions.addPhaseItem(vm.design, phase, item);
        });
    };

    vm.duplicatePhase = function(phaseIndex, event = null) {
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        $scope.$applyAsync(() => {
            const state = vm.accordionState[phaseIndex];
            accordionStateHelpers.insertAccordionState(vm.accordionState, phaseIndex+1, state);
            designEditActions.clonePhaseByIndex(vm.design, phaseIndex);
        });
    };

    vm.removeItemFromPhase = function(phase, item) {
        designEditActions.removeItem(vm.design, phase, item);
    };

    vm.toggleAccordion = function (index) {
        vm.accordionState[index] = !vm.accordionState[index];
    };

    vm.isAccordionOpen = function (index) {
        return vm.accordionState[index] || false;
    };      

    vm.showValidationToast = function(valid) {
        const translationKey = valid
            ? "run_validations_success"
            : "run_validations_errors";
        const className = valid ? undefined : "alert-warning";

        $translate(translationKey).then((result) => {
            toast.create({
                timeout:           4 * 1000,
                message:           result,
                className,
                containerClass:    "design-editor-toast-container",
                dismissible:       false,
                defaultToastClass: "toast",
                insertFromTop:     true,
            });
        });
    };

    vm.applyValidationState = function(validationErrors) {
        vm.validationErrors = validationErrors;

        if (vm.design) {
            vm.design.valid = vm.isDesignValid();
            if (!vm.design.valid) {
                vm.design.public = false;
            }
        }

        return vm.design?.valid === true;
    };

    vm.runValidations = function({ showToast = true } = {}) {
        if (!vm.design) {
            return false;
        }

        const validationResult = phaseValidationHelpers.validateDesign(vm.design);
        const valid = vm.applyValidationState(validationResult.validationErrors);

        if (showToast) {
            vm.showValidationToast(valid);
        }

        return valid;
    };

    vm.saveDesign = async function() {
        try {
            if (vm.design == null) {
                throw Error("Cannot save a null design");
            }

            vm.runValidations({ showToast: false });
            if (vm.hasServiceSettingErrors()) {
                vm.showSaveErrorToast("save_design_invalid_service_settings");
                return;
            }
            if (hasInvalidPhaseDuration(vm.design.phases)) {
                vm.showSaveErrorToast("save_design_invalid_phase_duration");
                return;
            }
            await DesignCatalogService.updateDesign(
                vm.designId,
                documentFromEditableDesign(vm.design),
                columnsFromEditableDesign(vm.design)
            );
            serverServiceErrors.clear();
            vm.rememberStoredDesign();

            $scope.$applyAsync(() => {
                $translate("save_design_success").then((result) => {
                    toast.create({
                        timeout: 3 * 1000,
                        message: result,
                        containerClass: 'design-editor-toast-container',
                        dismissible: false,
                        defaultToastClass: 'toast',
                        insertFromTop: true,
                    });
                });
            });
        } catch (error) {
            if (error?.data?.code === "INVALID_SERVICE_CONFIGURATION") {
                $scope.$applyAsync(() => vm.applyServerServiceErrors(error.data.errors));
            }
            if (isMissingCaseInputsSaveError(error)) {
                $scope.$applyAsync(() => vm.applyCaseInputs(error.data.errors));
            }
            // The case can no longer be associated (#924): clear it, so the
            // teacher can pick another case or save without one.
            if (isCaseNotAvailableError(error)) {
                $scope.$applyAsync(() => vm.clearAssociatedCase());
            }
            vm.showSaveErrorToast(designSaveErrorMessageKey(error));
            console.error(error);
        }
    };

    vm.showSaveErrorToast = function(translationKey) {
        $scope.$applyAsync(() => {
            $translate(translationKey).then((result) => {
                toast.create({
                    timeout: 5 * 1000,
                    message: result,
                    className: 'alert-danger',
                    dismissible: false,
                    containerClass: 'design-editor-toast-container',
                    defaultToastClass: 'toast',
                    insertFromTop: true
                });
            });
        });
    };

    vm.handleValidationResult = function (result) {
        const { type, context, messages } = result;
        
        // Handle global errors
        if (type === "global") {
            // console.debug(`[vm.handleValidationResult] global error handling`);
            if (messages.length > 0) {
                vm.validationErrors.global = messages;
            } else {
                vm.validationErrors.global = [];
            }
        }
    
        if (type === "phase") {
            const phaseKey = `phase_${context.phaseNumber}`;
    
            // Initialize the phase's error container if it doesn't exist
            if (!vm.validationErrors.phases[phaseKey]) {
                vm.validationErrors.phases[phaseKey] = {
                    items:             {}, // For item/question errors
                    groupingConfig:    [], // For grouping configuration errors
                    phaseInstructions: [], // For phase instructions errors
                    duration:          [], // For phase duration errors (#1107)
                    other:             [], // Other phase-related errors
                };
            }
    
            // Handle item (question/roles) errors
            if (context.itemNumber !== undefined) {
                const itemKey = `item_${context.itemNumber}`;
                if (messages.length > 0) {
                    vm.validationErrors.phases[phaseKey].items[itemKey] = messages;
                } else {
                    delete vm.validationErrors.phases[phaseKey].items[itemKey];
                }
            }
    
            // Handle grouping configuration errors
            if (context.groupingConfig) {
                if (messages.length > 0) {
                    vm.validationErrors.phases[phaseKey].groupingConfig = messages;
                } else {
                    vm.validationErrors.phases[phaseKey].groupingConfig = [];
                }
            }

            if (context.phaseInstructions) {
                if (messages.length > 0) {
                    vm.validationErrors.phases[phaseKey].phaseInstructions = messages;
                } else {
                    vm.validationErrors.phases[phaseKey].phaseInstructions = [];
                }
            }
    
            if (context.duration) {
                vm.validationErrors.phases[phaseKey].duration = [...messages];
            }

            // Handle general phase errors
            if (!context.itemNumber && !context.groupingConfig && !context.phaseInstructions
                && !context.duration) {
                if (messages.length > 0) {
                    vm.validationErrors.phases[phaseKey].other = messages;
                } else {
                    vm.validationErrors.phases[phaseKey].other = [];
                }
            }
    
            // Clean up the phase key if there are no errors
            if (phaseValidationHelpers.isPhaseValid(vm.validationErrors.phases[phaseKey])) {
                delete vm.validationErrors.phases[phaseKey];
            }
        }

        // Update the design's validity flag
        if (vm.design) {
            vm.design.valid = vm.isDesignValid();
            if (!vm.design.valid) {
                vm.design.public = false;
            }
        }

        // console.debug("Validation Errors:", JSON.stringify(vm.validationErrors));
    };

    vm.isDesignValid = function() {
        let valid = true;

        if (vm.validationErrors.global && vm.validationErrors.global.length > 0) {
            // console.debug("[isDesignValid] The design has global errors.");
            valid = false;
        }
        if (vm.validationErrors.phases && Object.keys(vm.validationErrors.phases).length > 0) {
            // console.debug("[isDesignValid] The design has phase errors.");
            valid = false;
        }
        if (vm.hasServiceSettingErrors()) {
            valid = false;
        }

        return valid;
    };

    vm.handleItemDeletion = function({ phaseNumber, deletedItem, index }) {
        // console.log("[handleItemDeletion]");
    
        // Validate that phaseNumber is provided and valid
        if (phaseNumber === undefined || phaseNumber === null) {
            console.warn("[handleItemDeletion] phaseNumber is missing or invalid:", phaseNumber);
            return;
        }
    
        // Validate that index is provided and valid
        if (index === undefined || index === null || index < 0) {
            console.warn("[handleItemDeletion] index is missing or invalid:", index);
            return;
        }
    
        const phaseKey = `phase_${phaseNumber}`;
        const itemKey = `item_${index + 1}`;
    
        // Check that the validationErrors structure is initialized
        if (!vm.validationErrors || !vm.validationErrors.phases) {
            console.warn("[handleItemDeletion] Validation errors structure is not initialized.");
            return;
        }
    
        // Check if the phase exists in validationErrors
        if (!vm.validationErrors.phases[phaseKey]) {
            console.warn(`[handleItemDeletion] Phase key '${phaseKey}' does not exist in validationErrors.`);
            return;
        }
    
        // Ensure the items field is initialized within the phase
        if (!vm.validationErrors.phases[phaseKey].items) {
            console.warn(`[handleItemDeletion] Items for phase '${phaseKey}' are not initialized.`);
            return;
        }
    
        // Check if the specific item exists in the phase
        if (!vm.validationErrors.phases[phaseKey].items[itemKey]) {
            console.warn(`[handleItemDeletion] Item key '${itemKey}' does not exist in phase '${phaseKey}'.`);
            return;
        }
    
        $scope.$applyAsync(() => {
            // Remove validation errors associated with the deleted item
            delete vm.validationErrors.phases[phaseKey].items[itemKey];
            // console.debug(`[handleItemDeletion] Validation errors for item '${itemKey}' in phase '${phaseKey}' deleted.`);
        
            // Update keys for subsequent items
            const itemKeys = Object.keys(vm.validationErrors.phases[phaseKey].items).sort();
            itemKeys.forEach((currentKey) => {
                const currentIndex = parseInt(currentKey.split('_')[1], 10);
                if (currentIndex > index + 1) {
                    const newKey = `item_${currentIndex - 1}`;
                    vm.validationErrors.phases[phaseKey].items[newKey] = vm.validationErrors.phases[phaseKey].items[currentKey];
                    delete vm.validationErrors.phases[phaseKey].items[currentKey];
                    // console.debug(`[handleItemDeletion] Item key updated from '${currentKey}' to '${newKey}'.`);
                }
            });
        
            // Clean up the phase if it has no remaining errors
            const phaseErrors = vm.validationErrors.phases[phaseKey];
            if (
                Object.keys(phaseErrors.items).length === 0 &&
                phaseErrors.groupingConfig.length === 0 &&
                phaseErrors.other.length === 0
            ) {
                delete vm.validationErrors.phases[phaseKey];
                // console.debug(`[handleItemDeletion] Phase '${phaseKey}' has no errors left and was removed.`);
            }
        });
    };

    vm.handlePhaseDeletion = function (deletedIndex) {
        // console.debug(`[handlePhaseDeletion] Deleted phase at index: ${deletedIndex}`);
    
        const phaseKeyPrefix = 'phase_';

        // Remove the accordion state entry
        accordionStateHelpers.removeAccordionState(vm.accordionState, deletedIndex);
    
        $scope.$applyAsync(function() {
            // Removes errors associated with the deleted phase
            const phaseKey = `${phaseKeyPrefix}${deletedIndex + 1}`;
            if (vm.validationErrors.phases && vm.validationErrors.phases[phaseKey]) {
                delete vm.validationErrors.phases[phaseKey];
                // console.debug(`[handlePhaseDeletion] Removed validation errors for ${phaseKey}`);
                // console.debug(`[handlePhaseDeletion] validation errors ${JSON.stringify(vm.validationErrors.phases)}`);
            }
        
            // Updates the keys of the remaining phases
            if (vm.validationErrors.phases) {
                const updatedPhases = {};
                Object.keys(vm.validationErrors.phases).forEach((key) => {
                    const phaseNumber = parseInt(key.split('_')[1], 10);
                    if (phaseNumber > deletedIndex + 1) {
                        const newPhaseKey = `${phaseKeyPrefix}${phaseNumber - 1}`;
                        updatedPhases[newPhaseKey] = vm.validationErrors.phases[key];
                        // console.debug(`[handlePhaseDeletion] Updated phase key: ${key} -> ${newPhaseKey}`);
                    } else {
                        updatedPhases[key] = vm.validationErrors.phases[key];
                    }
                });
                // console.debug(`[handlePhaseDeletion] validation errors post update ${JSON.stringify(vm.validationErrors.phases)}`);
                vm.validationErrors.phases = updatedPhases;
            }
        });
    };

    vm.handlePhaseMove = function ({ fromIndex, toIndex }) {
        // console.log(`[handlePhaseMove] Moving phase from ${fromIndex + 1} to ${toIndex + 1}`);
    
        const fromPhaseKey = `phase_${fromIndex + 1}`;
        const toPhaseKey = `phase_${toIndex + 1}`;

        // Move the accordion state entry accordingly
        const up = fromIndex - toIndex > 0;
        if (up) {
            accordionStateHelpers.moveAccordionStateUp(vm.accordionState, fromIndex);
        } else {
            accordionStateHelpers.moveAccordionStateDown(vm.accordionState, fromIndex);
        }

        // Ensure validationErrors and phases exist
        if (!vm.validationErrors || !vm.validationErrors.phases) {
            console.warn("[handlePhaseMove] validationErrors or phases structure is not initialized.");
            return;
        }
    
        $scope.$applyAsync(function () {
            // Case 1: Both phases exist in validationErrors
            if (vm.validationErrors.phases[fromPhaseKey] && vm.validationErrors.phases[toPhaseKey]) {
                const temp = vm.validationErrors.phases[fromPhaseKey];
                vm.validationErrors.phases[fromPhaseKey] = vm.validationErrors.phases[toPhaseKey];
                vm.validationErrors.phases[toPhaseKey] = temp;
                // console.debug(`[handlePhaseMove] Swapped validation errors for phases ${fromPhaseKey} and ${toPhaseKey}.`);
            }
            // Case 2: Only the "from" phase exists in validationErrors
            else if (vm.validationErrors.phases[fromPhaseKey] && !vm.validationErrors.phases[toPhaseKey]) {
                vm.validationErrors.phases[toPhaseKey] = vm.validationErrors.phases[fromPhaseKey];
                delete vm.validationErrors.phases[fromPhaseKey];
                // console.debug(`[handlePhaseMove] Moved validation errors from ${fromPhaseKey} to ${toPhaseKey}.`);
            }
            // Case 3: Only the "to" phase exists in validationErrors
            else if (!vm.validationErrors.phases[fromPhaseKey] && vm.validationErrors.phases[toPhaseKey]) {
                vm.validationErrors.phases[fromPhaseKey] = vm.validationErrors.phases[toPhaseKey];
                delete vm.validationErrors.phases[toPhaseKey];
                // console.debug(`[handlePhaseMove] Moved validation errors from ${toPhaseKey} to ${fromPhaseKey}.`);
            }
            // Case 4: Neither phase exists in validationErrors
            else {
                // console.debug("[handlePhaseMove] Neither phase has validation errors. No updates needed.");
            }
        });
    };

    vm.handleItemMove = function ({ phaseNumber, fromIndex, toIndex }) {
        const phaseKey = `phase_${phaseNumber}`;
        const fromItemKey = `item_${fromIndex + 1}`;
        const toItemKey = `item_${toIndex + 1}`;

        $scope.$applyAsync(function() {
            // Case 1: Both items exist in validationErrors
            const phaseErrors = vm.validationErrors.phases[phaseKey];
            if (phaseErrors && phaseErrors.items[fromItemKey] && phaseErrors.items[toItemKey]) {
                const temp = phaseErrors.items[fromItemKey];
                phaseErrors.items[fromItemKey] = phaseErrors.items[toItemKey];
                phaseErrors.items[toItemKey] = temp;
                // console.debug(
                //     `[handleItemMove] Swapped validation errors for items ${fromItemKey} and ${toItemKey} in phase ${phaseNumber}.`);
            }
            // Case 2: Only the "from" item exists in validationErrors
            else if (phaseErrors && !phaseErrors.items[toItemKey]) {
                phaseErrors.items[toItemKey] = phaseErrors.items[fromItemKey];
                delete phaseErrors.items[fromItemKey];
                // console.debug(`[handleItemMove] Moved validation errors from ${fromItemKey} to ${toItemKey} in phase ${phaseNumber}.`);
            }
            // Case 3: Only the "to" item exists in validationErrors
            else if (!phaseErrors.items[fromItemKey] && phaseErrors.items[toItemKey]) {
                phaseErrors.items[fromItemKey] = phaseErrors.items[toItemKey];
                delete phaseErrors.items[toItemKey];
                // console.debug(`[handleItemMove] Moved validation errors from ${toItemKey} to ${fromItemKey}.`);
            }

            // Case 4: Neither phase exists in validationErrors
            else {
                // console.debug("[handleItemMove] Neither phase has validation errors. No updates needed.");
            }
        });
    };

    vm.handleItemDeletion = function ({ phaseNumber, deletedIndex, index }) {
        const normalizedDeletedIndex = Number.isInteger(deletedIndex) ? deletedIndex : index;
        // console.debug(
        //    `[handleItemDeletion] Deleted item at index: ${normalizedDeletedIndex}, phase ${phaseNumber}`);
    
        const phaseKeyPrefix = "phase_";
        const phaseKey = `${phaseKeyPrefix}${phaseNumber}`;
        const itemKey = `item_${normalizedDeletedIndex + 1}`;

        $scope.$applyAsync(function() {
            // Removes errors associated with the deleted phase
            const phaseErrors = vm.validationErrors.phases[phaseKey];
            if (!phaseErrors || !Number.isInteger(normalizedDeletedIndex)) {
                vm.runValidations({ showToast: false });
                return;
            }

            if (phaseErrors && phaseErrors.items[itemKey]) {
                delete phaseErrors.items[itemKey];

                if (Object.keys(phaseErrors.items).length == 0) {
                    delete phaseErrors.items;
                }

                const phaseValid = phaseValidationHelpers.isPhaseValid(phaseErrors);
                
                if (phaseValid) {
                    delete vm.validationErrors.phases[phaseKey];

                    // console.debug(`[handleItemDeletion] Removed validation errors for ${phaseKey}`);
                    // console.debug(
                    //     `[handleItemDeletion] No further operations are required for ${phaseKey}, deleting it from validation errors.`);
                    
                    // No further updates are required
                    vm.runValidations({ showToast: false });
                    return;
                }
    
                // console.debug(`[handleItemDeletion] validation errors ${JSON.stringify(vm.validationErrors.phases)}`);
            }
        
            // Updates the keys of the remaining items
            if (phaseErrors.items) {
                const updatedItems = {};
                Object.keys(phaseErrors.items).forEach((key) => {
                    const itemNumber = parseInt(key.split("_")[1], 10);
                    if (itemNumber > normalizedDeletedIndex + 1) {
                        const newItemKey = `${phaseKeyPrefix}${itemNumber - 1}`;
                        updatedItems[newItemKey] = phaseErrors.items[key];
                        // console.debug(`[handleItemDeletion] Updated phase key: ${key} -> ${newItemKey}`);
                    } else {
                        updatedItems[key] = phaseErrors.items[key];
                    }
                });
                console.debug(`[handleItemDeletion] validation errors post update ${JSON.stringify(phaseErrors.items)}`);
                phaseErrors.items = updatedItems;
            }

            vm.runValidations({ showToast: false });
        });
    };

    vm.getSortedPhaseErrorKeys = function () {
        return Object.keys(vm.validationErrors.phases).sort((a, b) => {
            const phaseNumberA = parseInt(a.split('_')[1], 10);
            const phaseNumberB = parseInt(b.split('_')[1], 10);
            return phaseNumberA - phaseNumberB;
        });
    };    
   
    vm.scrollToPhase = function (phaseKey) {
        const elementId = phaseKey;
        const element = document.getElementById(elementId);
        if (element) {
            element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    };    
    
    vm.init();
}
