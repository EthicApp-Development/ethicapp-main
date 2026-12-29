// No template uses ngAnimate directly, but angular-ui-bootstrap waits on it
// for Bootstrap's CSS transitions: the accordion of the design editor and
// viewer expands and collapses in height, and modals fade out on close.
// Without it both happen at once (#1514).
import 'angular-animate';
import "angular-toggle-switch";
import { ActivityStateService } from "../../services/activity-state.service.js";
import { ActivityCatalogService } from "../../services/activity-catalog.service.js";
// The row actions of an activity and their notices, on Activities and the home (#1094).
import { ActivityRowActionsService } from "../../services/activity-row-actions.service.js";
import { DesignStateService } from "../../services/design-state.service.js";
import { DesignCatalogService } from "../../services/design-catalog.service.js";
import { DesignPublicationService } from "../../services/design-publication.service.js";
import { CaseVideoPickerService } from "../../services/case-video-picker.service.js";
import { CasePublicationNoticeService } from "../../services/case-publication-notice.service.js";
import { DesignDeleteConfirmService } from "../../services/design-delete-confirm.service.js";
import { CaseDeleteConfirmService } from "../../services/case-delete-confirm.service.js";
import { CasesCatalogService } from "../../services/cases-catalog.service.js";
import { CaseAnalysesService } from "../../services/case-analyses.service.js";
import {
    CaseAnalysisAddDialogService,
} from "../../services/case-analysis-add-dialog.service.js";
import {
    CaseAnalysisRemoveDialogService,
} from "../../services/case-analysis-remove-dialog.service.js";
import { DesignAnalysesService } from "../../services/design-analyses.service.js";
import { ExternalServicesCatalogService } from "../../services/external-services-catalog.service.js";
import { LanguageCatalogService } from "../../services/language-catalog.service.js";
import { TagCatalogService } from "../../services/tag-catalog.service.js";
import { TakeoutService } from "../../services/takeout.service.js";
import { TeacherGroupChatService } from "../../services/teacher-group-chat.service.js";
import { TeacherToastService } from "../../services/teacher-toast.service.js";
import { TutorModesService } from "../../services/tutor-modes.service.js";
import { ActivityReportsService } from "../../services/activity-reports.service.js";
// Corrections and restarts of a running activity, from the dashboard (epic #1414, #1423).
import { ActivityCorrectionsService } from "../../services/activity-corrections.service.js";
import { ItemCorrectionDialogService } from "../../services/item-correction-dialog.service.js";
import {
    PhaseInstructionsDialogService,
} from "../../services/phase-instructions-dialog.service.js";
import { PhaseItemsDialogService } from "../../services/phase-items-dialog.service.js";
import { PhaseRestartDialogService } from "../../services/phase-restart-dialog.service.js";
import UserProfileService from "../../services/user-profile.service.js";
import SocketService from '../../services/socket.service.js';
import { guardTranslationInstant } from "../../helpers/translation-id-guard.js";
import {
    SessionExpiryService,
    sessionExpiredNoticeComponent,
    sessionExpiryInterceptor
} from "../../services/session-expiry.service.js";

var app = angular.module("TeacherApp", ["ngSanitize",
    "ui.bootstrap", "ngFileUpload",
    "pascalprecht.translate",
    "ngRoute", "toggle-switch",
    'ngAnimate']
);

app.factory("SocketService", function () { return SocketService } );
app.factory("TeacherSocketService", ["SocketService", function (SocketService) {
    return SocketService('teacher');
}]);

app.factory("ActivityStateService", ["$http", "TeacherSocketService", ActivityStateService])
    .factory("TeacherGroupChatService", ["$http", "TeacherSocketService", TeacherGroupChatService])
    .factory("ActivityCatalogService", ["$http", ActivityCatalogService])
    .factory("ActivityRowActionsService", ["$rootScope", "$location", "$translate", "$window",
        "$timeout", "ActivityCatalogService", ActivityRowActionsService])
    .factory("DesignCatalogService", ["$rootScope", "$http", DesignCatalogService])
    .factory("DesignPublicationService", ["$uibModal", "DesignCatalogService", "CasesCatalogService", DesignPublicationService])
    .factory("CaseVideoPickerService", ["$uibModal", CaseVideoPickerService])
    .factory("CasePublicationNoticeService", ["$uibModal", CasePublicationNoticeService])
    .factory("DesignDeleteConfirmService", ["$uibModal", DesignDeleteConfirmService])
    .factory("CaseDeleteConfirmService",
        ["$uibModal", "CasesCatalogService", CaseDeleteConfirmService])
    .factory("DesignStateService", ["$rootScope", "$http", DesignStateService])
    .factory("ExternalServicesCatalogService",
        ["$http", "LanguageCatalogService", ExternalServicesCatalogService])
    .factory("UserProfileService", ["$http", "$rootScope", "Upload", UserProfileService])
    .factory("CasesCatalogService", ["$rootScope", "$http", CasesCatalogService])
    .factory("CaseAnalysesService", ["$http", CaseAnalysesService])
    .factory("CaseAnalysisAddDialogService",
        ["$uibModal", "CaseAnalysesService", CaseAnalysisAddDialogService])
    .factory("CaseAnalysisRemoveDialogService",
        ["$uibModal", "CaseAnalysesService", CaseAnalysisRemoveDialogService])
    .factory("DesignAnalysesService", ["$http", DesignAnalysesService])
    .factory("TutorModesService", ["$http", TutorModesService])
    .factory("ActivityReportsService", ["$http", ActivityReportsService])
    .factory("ActivityCorrectionsService", ["$http", ActivityCorrectionsService])
    .factory("ItemCorrectionDialogService",
        ["$uibModal", "ActivityCorrectionsService", ItemCorrectionDialogService])
    .factory("PhaseInstructionsDialogService",
        ["$uibModal", "ActivityCorrectionsService", PhaseInstructionsDialogService])
    .factory("PhaseItemsDialogService",
        ["$uibModal", "ActivityCorrectionsService", PhaseItemsDialogService])
    .factory("PhaseRestartDialogService",
        ["$uibModal", "ActivityStateService", PhaseRestartDialogService])
    .factory("LanguageCatalogService", ["$http", "$translate", LanguageCatalogService])
    .factory("TagCatalogService", ["$http", "$translate", TagCatalogService])
    .factory("TakeoutService", ["$http", TakeoutService]);
app.service("toast", ["$rootScope", "$timeout", TeacherToastService]);

// One notice and one redirect to sign-in when API calls find the session expired.
app.service("SessionExpiryService", ["$timeout", "$window", SessionExpiryService]);
app.factory("sessionExpiryInterceptor", ["$q", "SessionExpiryService", sessionExpiryInterceptor]);
app.config(["$httpProvider", function($httpProvider) {
    $httpProvider.interceptors.push("sessionExpiryInterceptor");
}]);
app.component("sessionExpiredNotice", sessionExpiredNoticeComponent);

import { LocalesController } from "../../controllers/common/locales.controller.js";
// The home's activities in progress and recently finished (#1098).
import { HomeActivitiesController }
    from "../../controllers/teacher/home-activities.controller.js";
// The Activities page (#1050, epic #1046).
import { ActivitiesPageController }
    from "../../controllers/teacher/activities-page.controller.js";
import { ActivityReportsController } from "../../controllers/teacher/activity-reports.controller.js";
// The Designs page (#975, epic #966).
import { DesignsPageController } from "../../controllers/teacher/designs-page.controller.js";
// The "Launch an activity" wizard (#971, epic #965).
import { LaunchActivityWizardController }
    from "../../controllers/teacher/launch-activity-wizard.controller.js";
import { CreateDesignController } from "../../controllers/teacher/create_design.controller.js";
import { DashboardController } from "../../controllers/teacher/dashboard.controller.js";
import { ErrorController } from "../../controllers/teacher/error.controller.js";
import { VoidController } from "../../controllers/common/void.controller.js";
import { DesignEditorController } from "../../controllers/teacher/design-editor.controller.js";
import { DesignViewerController } from "../../controllers/teacher/design-viewer.controller.js";
import { CasesController } from "../../controllers/teacher/cases.controller.js";
// The Cases page (#1013, epic #1008).
import { CasesPageController } from "../../controllers/teacher/cases-page.controller.js";
// The case view (#1018, epic #1008), and the list URL its "← Cases" returns to.
import { CaseViewController } from "../../controllers/teacher/case-view.controller.js";
import {
    CasesListLocationService,
    trackCasesListLocation,
} from "../../services/cases-list-location.service.js";
import { ProfileController } from "../../controllers/teacher/profile.controller.js";

import { TeacherRouter } from "./teacher-routes.js";
app.config(TeacherRouter);

app.run(function($rootScope, $location) {
    $rootScope.navigateTo = function(path) {
        //console.log(`[navigateTo] navigating to ${path}`);
        $rootScope.$applyAsync(() => {
            $location.path(path);
        });
    };

    $rootScope.isTeacherNavActive = function(path) {
        const currentPath = $location.path() || "/";
        if (path === "/") {
            return currentPath === "/";
        }

        return currentPath === path || currentPath.startsWith(`${path}/`);
    };
});

app.run(function($rootScope) {
    $rootScope.$on('$routeChangeError', function(event, current, previous, rejection) {
        console.error('Failed to load route:', current.originalPath);
    });
});

// Only names are looked up as translation ids; see
// helpers/translation-id-guard.js.
app.config(["$provide", function($provide) {
    $provide.decorator("$translate", ["$delegate", "$interpolate", function($delegate, $interpolate) {
        $delegate.instant = guardTranslationInstant($delegate.instant, $interpolate.startSymbol());
        return $delegate;
    }]);
}]);

// Set up language
app.config(function($translateProvider) {
    // Configure how values are sanitized
    $translateProvider.useSanitizeValueStrategy("sanitizeParameters");

    // Load translation files from static assets
    $translateProvider.useStaticFilesLoader({
        prefix: "assets/locales/", 
        suffix: ".json"
    });

    $translateProvider.registerAvailableLanguageKeys(["en_US", "es_CL"], {
        "en": "en_US",
        "en_*": "en_US",
        "es": "es_CL",
        "es_*": "es_CL",
        "*": "en_US",
    });

    // Automatically determine the preferred language based on the browser
    $translateProvider.determinePreferredLanguage();

    // Fallback to a default language if the browser's language is not supported
    $translateProvider.fallbackLanguage("en_US");
});

app.run(["$translate", "UserProfileService", "LanguageCatalogService", function($translate, UserProfileService, LanguageCatalogService) {
    UserProfileService.getProfile()
        .then((profile) => {
            if (profile?.preferred_locale) {
                return $translate.use(LanguageCatalogService.getUiLanguageCodeForLocale(profile.preferred_locale));
            }
            return null;
        })
        .catch((error) => {
            console.error("Could not apply preferred locale:", error);
        });
}]);

// Inject controllers into application
app.controller("LocalesController", 
    ["$translate", "$scope", "$rootScope", LocalesController]); 
app.controller("HomeActivitiesController",
    ["$scope", "$rootScope", "$translate", "ActivityCatalogService", "DesignCatalogService",
        "ActivityRowActionsService", HomeActivitiesController]);
app.controller("ActivitiesPageController",
    ["$scope", "$rootScope", "$location", "$translate", "ActivityCatalogService",
        "DesignCatalogService", "ActivityRowActionsService", ActivitiesPageController]);
app.controller("ActivityReportsController",
    ["$scope", "$routeParams", "$window", "ActivityReportsService", ActivityReportsController]);
app.controller("DesignsPageController",
    ["$scope", "$location", "$translate", "toast", "DesignCatalogService",
        "DesignPublicationService", "ActivityCatalogService",
        "DesignDeleteConfirmService", "$timeout", DesignsPageController]);
app.controller("LaunchActivityWizardController",
    ["$scope", "$rootScope", "$routeParams", "$location", "$timeout", "$window",
        "DesignCatalogService", "ActivityCatalogService", "ExternalServicesCatalogService",
        "LanguageCatalogService", LaunchActivityWizardController]);
app.controller("CreateDesignController", 
    ["$scope", "$window", "DesignCatalogService", "UserProfileService",
        "LanguageCatalogService", "$location", "CasesCatalogService", CreateDesignController]);
app.controller("DashboardController", 
    ["$scope", "$routeParams", "$http", "$translate", "$timeout",
        "ActivityStateService", "ActivityCatalogService", "DesignCatalogService",
        "CasesCatalogService", "LanguageCatalogService", "$window", "toast",
        DashboardController]);
app.controller("DesignViewerController", 
    ["$scope", "$routeParams", "$window", "DesignCatalogService", "CasesCatalogService",
        "DesignPublicationService", DesignViewerController]);
app.controller("CasesController",
    ["$scope", "$routeParams", "$window", "$translate", "toast",
        "CasesCatalogService", "LanguageCatalogService", "UserProfileService",
        "CasePublicationNoticeService", CasesController]);
app.controller("CasesPageController",
    ["$scope", "$location", "$translate", "$interval", "toast",
        "CasesCatalogService", "LanguageCatalogService", "CasePublicationNoticeService",
        "$timeout", "CaseDeleteConfirmService", CasesPageController]);
app.factory("CasesListLocationService", [CasesListLocationService]);
app.run(["$rootScope", "$location", "CasesListLocationService", trackCasesListLocation]);
app.controller("CaseViewController",
    ["$scope", "$routeParams", "$interval", "$translate", "toast",
        "CasesCatalogService", "LanguageCatalogService", "UserProfileService",
        "CasesListLocationService", "$location", "CaseDeleteConfirmService",
        CaseViewController]);
app.controller("ErrorController", 
    ["$scope", "$window", "$routeParams",
        ErrorController]);
app.controller("DesignEditorController", 
    ["$scope", "$translate", "$timeout", "$routeParams", "DesignStateService",
        "DesignCatalogService", "CasesCatalogService", "LanguageCatalogService",
        "ExternalServicesCatalogService", "toast", "$rootScope", DesignEditorController]);
app.controller("VoidController", [VoidController]);
app.controller("ProfileController", ["$scope", "$translate", "toast", "UserProfileService", "LanguageCatalogService", ProfileController]);

import { connectedUsersDirective, ConnectedUsersDirectiveController } from "../../directives/connected-users.directive.js";
import { activityControlsDirective } from "../../directives/activity-controls.directive.js";
import { phaseDescriptionDirective } from "../../directives/phase-description.directive.js";
import { phaseStateDirective } from "../../directives/phase-state.directive.js";
import { groupPhaseTableDirective } from "../../directives/group-phase-table.directive.js";
import { individualPhaseTableDirective } from "../../directives/individual-phase-table.directive.js";
import phaseModeValueAdapter from "../../directives/phase-mode-value-adapter.directive.js";
import phaseDeleterDirective from "../../directives/phase-deleter.directive.js";
import { designViewerDirective } from '../../directives/design-viewer.directive.js';
import copyToClipboardDirective from '../../directives/copy-to-clipboard.directive.js';
import tooltipDirective from   '../../directives/tooltip.directive.js';
import holdToConfirmDirective from "../../directives/hold-to-confirm.directive.js";
import { caseAnalysisComponentHostDirective }
    from "../../directives/case-analysis-component-host.directive.js";
// "Show more" for clamped text in the activity dashboard's rail (#894).
import { clampOverflowDirective } from "../../directives/clamp-overflow.directive.js";
// Escape hides a dashboard tooltip while it is hovered or focused (#956).
import { dismissibleTipDirective } from "../../directives/dismissible-tip.directive.js";

app.directive("connectedUsers", connectedUsersDirective);
app.directive("activityControls", activityControlsDirective);
app.directive('phaseDescription', phaseDescriptionDirective);
app.directive("phaseState", phaseStateDirective);
app.directive("groupPhaseTable", groupPhaseTableDirective);
app.directive("individualPhaseTable", individualPhaseTableDirective);
app.directive("phaseModeValueAdapter", phaseModeValueAdapter);
app.directive("designViewer", designViewerDirective);
app.directive("tooltip", ["$translate", "$timeout", tooltipDirective]);
app.directive("copyToClipboard", copyToClipboardDirective);
app.directive("phaseDeleter", ["$translate", phaseDeleterDirective]);
app.directive("holdToConfirm", ["$timeout", holdToConfirmDirective]);
app.directive("caseAnalysisComponentHost", ["$compile", caseAnalysisComponentHostDirective]);
app.directive("clampOverflow", ["$parse", clampOverflowDirective]);
app.directive("dismissibleTip", ["$document", dismissibleTipDirective]);

app.controller("ConnectedUsersDirectiveController", ["$scope", "ActivityStateService", "$translate",
    ConnectedUsersDirectiveController]);

import { activityDescriptionComponent } from "../../components/activity-description.component.js";
// The En curso, Terminadas and Archivadas tables of Actividades (#1095).
import { activitiesTableComponent } from "../../components/activities-table.component.js";
// The sticky bar of the activity dashboard (#893).
import activityBarComponent from "../../components/activity-bar.component.js";
// The phase clock and "+1 min" in that bar (#1115).
import phaseTimerComponent from "../../components/phase-timer.component.js";
// The phase navigator in the activity dashboard's rail (#894).
import phaseNavigatorComponent from "../../components/phase-navigator.component.js";
// The response detail panel of the activity dashboard and its contents (#896).
import responseDetailPanelComponent from "../../components/response-detail-panel.component.js";
import studentResponseDetailComponent from "../../components/student-response-detail.component.js";
import groupResponseDetailComponent from "../../components/group-response-detail.component.js";
import sdItemEditorComponent from "../../components/sd-item-editor.component.js";
import groupingModeSelectorComponent from "../../components/grouping-mode-selector.component.js";
import serviceConfigurationFormComponent
    from "../../components/service-configuration-form.component.js";
import phaseExternalServicesSummaryComponent
    from "../../components/phase-external-services-summary.component.js";
import richTextComponent from "../../components/rich-text.component.js";
import richTextEditorComponent from "../../components/rich-text-editor.component.js";
import previousPhasesSelectorComponent from "../../components/previous-phases-selector.component.js";
import contextItemsPickerComponent from "../../components/context-items-picker.component.js";
import numericInputWithSpinbuttonComponent from "../../components/numeric-input-with-spinbutton.component.js";
import phaseMoverComponent from "../../components/phase-mover.component.js";
import itemDeleterComponent from "../../components/item-deleter.component.js";
import itemDuplicatorComponent from "../../components/item-duplicator.component.js";
import designErrorSummaryComponent from "../../components/design-error-summary.component.js";
import itemMoverComponent from '../../components/item-mover.component.js';
import designItemComponent from '../../components/design-item.component.js';
// The design preview of the launch wizard's first step (#971).
import launchDesignPreviewComponent from "../../components/launch-design-preview.component.js";
// The launch wizard's second step: identify and launch (#972).
import launchActivityStepComponent from "../../components/launch-activity-step.component.js";
import caseSearchSelectorComponent from "../../components/case-search-selector.component.js";
import caseDocumentViewerComponent from "../../components/case-document-viewer.component.js";
import caseMaterialComponent from "../../components/case-material.component.js";
import caseViewTabsComponent from "../../components/case-view-tabs.component.js";
import caseAnalysisPanelComponent from "../../components/case-analysis-panel.component.js";
// Components of analysis tabs, compiled by `ui.component` through the allowlist
// in helpers/case-analyses.js (CASE_ANALYSIS_COMPONENTS).
import mockCaseAnalysisViewComponent from "../../components/mock-case-analysis-view.component.js";
// Case Analyst: case evaluation (#844).
import caseEvaluationViewComponent from "../../components/case-evaluation-view.component.js";
import caseEvidenceInventoryViewComponent
    from "../../components/case-evidence-inventory-view.component.js";
// The claim typology of a design, in the design view (#849).
import claimTypologyPanelComponent from "../../components/claim-typology-panel.component.js";
import claimTypologyQuestionsComponent from "../../components/claim-typology-questions.component.js";
// The tutor questions running in the basic mode, in the activity view (#865).
import tutorModeWarningsComponent from "../../components/tutor-mode-warnings.component.js";
// Case Analyst: topic listing (#845).
import caseTopicListingViewComponent from "../../components/case-topic-listing-view.component.js";
import videoFacadeComponent from "../../components/video-facade.component.js";
import caseAuthorEditorComponent from "../../components/case-author-editor.component.js";
import caseFormEditorComponent from "../../components/case-form-editor.component.js";
import caseAttachedDocumentsEditorComponent
    from "../../components/case-attached-documents-editor.component.js";
import caseAnalysisOptionsComponent from "../../components/case-analysis-options.component.js";
import caseRightsEditorComponent from "../../components/case-rights-editor.component.js";
import tagSelectorComponent from "../../components/tag-selector.component.js";
import phaseInstructionsEditComponent from "../../components/phase-instructions-edit.component.js";
import teacherGroupChatComponent from "../../components/teacher-group-chat.component.js";
import teacherToastComponent from "../../components/teacher-toast.component.js";
// The notice after an activity's row action, on Activities and the home (#1094).
import activityActionNoticeComponent from "../../components/activity-action-notice.component.js";
// The page of a teacher with no activities, on Activities and the home (#1098).
import activitiesEmptyPageComponent from "../../components/activities-empty-page.component.js";
// "Download my data" on the profile page (#1303).
import takeoutSectionComponent from "../../components/takeout-section.component.js";
// "Import my data" on the profile page (#1466, epic #1460).
import takeoutImportSectionComponent
    from "../../components/takeout-import-section.component.js";
// The activity dashboard's Design tab, where a running activity is edited (#1444).
import activityDesignComponent from "../../components/activity-design.component.js";

app.component('activityDescription', activityDescriptionComponent);
app.component("activitiesTable", activitiesTableComponent);
app.component("activityBar", activityBarComponent);
app.component("phaseTimer", phaseTimerComponent);
app.component("phaseNavigator", phaseNavigatorComponent);
app.component("responseDetailPanel", responseDetailPanelComponent);
app.component("studentResponseDetail", studentResponseDetailComponent);
app.component("groupResponseDetail", groupResponseDetailComponent);
app.component('groupingModeSelector', groupingModeSelectorComponent);
app.component("serviceConfigurationForm", serviceConfigurationFormComponent);
app.component("phaseExternalServicesSummary", phaseExternalServicesSummaryComponent);
app.component("richText", richTextComponent);
app.component("richTextEditor", richTextEditorComponent);
app.component('previousPhasesSelector', previousPhasesSelectorComponent);
app.component('contextItemsPicker', contextItemsPickerComponent);
app.component('numericInputWithSpinbutton', numericInputWithSpinbuttonComponent);
app.component('phaseMover', phaseMoverComponent);
app.component('itemMover', itemMoverComponent);
app.component('itemDeleter', itemDeleterComponent);
app.component('itemDuplicator', itemDuplicatorComponent);
app.component('designErrorSummary', designErrorSummaryComponent);
app.component('sdItemEditor', sdItemEditorComponent);
app.component('designItem', designItemComponent);
app.component("launchDesignPreview", launchDesignPreviewComponent);
app.component("launchActivityStep", launchActivityStepComponent);
app.component("caseSearchSelector", caseSearchSelectorComponent);
app.component("caseDocumentViewer", caseDocumentViewerComponent);
app.component("caseMaterial", caseMaterialComponent);
app.component("caseViewTabs", caseViewTabsComponent);
app.component("caseAnalysisPanel", caseAnalysisPanelComponent);
app.component("mockCaseAnalysisView", mockCaseAnalysisViewComponent);
// Case Analyst: case evaluation (#844).
app.component("caseEvaluationView", caseEvaluationViewComponent);
app.component("caseEvidenceInventoryView", caseEvidenceInventoryViewComponent);
// The claim typology of a design, in the design view (#849).
app.component("claimTypologyPanel", claimTypologyPanelComponent);
app.component("claimTypologyQuestions", claimTypologyQuestionsComponent);
// The tutor questions running in the basic mode, in the activity view (#865).
app.component("tutorModeWarnings", tutorModeWarningsComponent);
// Case Analyst: topic listing (#845).
app.component("caseTopicListingView", caseTopicListingViewComponent);
app.component("videoFacade", videoFacadeComponent);
app.component("caseAuthorEditor", caseAuthorEditorComponent);
app.component("caseFormEditor", caseFormEditorComponent);
app.component("caseAttachedDocumentsEditor", caseAttachedDocumentsEditorComponent);
app.component("caseAnalysisOptions", caseAnalysisOptionsComponent);
app.component("caseRightsEditor", caseRightsEditorComponent);
app.component("tagSelector", tagSelectorComponent);
app.component("phaseInstructionsEdit", phaseInstructionsEditComponent);
app.component("teacherGroupChat", teacherGroupChatComponent);
app.component("toast", teacherToastComponent);
app.component("activityActionNotice", activityActionNoticeComponent);
app.component("activitiesEmptyPage", activitiesEmptyPageComponent);
app.component("takeoutSection", takeoutSectionComponent);
app.component("takeoutImportSection", takeoutImportSectionComponent);
app.component("activityDesign", activityDesignComponent);

import { userRolesFilter } from '../../filters/user-roles.filter.js';
app.filter("roleTranslate", ["$translate", userRolesFilter]);
// The participant search over the activity dashboard's tables (#894).
import { participantSearchFilter } from "../../filters/participant-search.filter.js";
app.filter("participantSearch", participantSearchFilter);
