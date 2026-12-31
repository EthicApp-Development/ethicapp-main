// No template uses ngAnimate directly, but angular-ui-bootstrap waits on it
// for Bootstrap's CSS transitions: modals fade out on close. Without it they
// close at once (#1514).
import 'angular-animate';
import { CasePublicationNoticeService } from "../../services/case-publication-notice.service.js";
import { CasesCatalogService } from "../../services/cases-catalog.service.js";
import { ExternalServicesCatalogService } from "../../services/external-services-catalog.service.js";
import { LanguageCatalogService } from "../../services/language-catalog.service.js";
import { TagCatalogService } from "../../services/tag-catalog.service.js";
import { TeacherToastService } from "../../services/teacher-toast.service.js";
import UserProfileService from "../../services/user-profile.service.js";
import { guardTranslationInstant } from "../../helpers/translation-id-guard.js";
import {
    SessionExpiryService,
    sessionExpiredNoticeComponent,
    sessionExpiryInterceptor
} from "../../services/session-expiry.service.js";

var app = angular.module("TeacherApp", ["ngSanitize",
    "ui.bootstrap", "ngFileUpload",
    "pascalprecht.translate",
    "ngRoute",
    'ngAnimate']
);

app.factory("CasePublicationNoticeService", ["$uibModal", CasePublicationNoticeService])
    .factory("ExternalServicesCatalogService",
        ["$http", "LanguageCatalogService", ExternalServicesCatalogService])
    .factory("UserProfileService", ["$http", UserProfileService])
    .factory("CasesCatalogService", ["$rootScope", "$http", CasesCatalogService])
    .factory("LanguageCatalogService", ["$http", "$translate", LanguageCatalogService])
    .factory("TagCatalogService", ["$http", "$translate", TagCatalogService]);
app.service("toast", ["$rootScope", "$timeout", TeacherToastService]);

// One notice and one redirect to sign-in when API calls find the session expired.
app.service("SessionExpiryService", ["$timeout", "$window", SessionExpiryService]);
app.factory("sessionExpiryInterceptor", ["$q", "SessionExpiryService", sessionExpiryInterceptor]);
app.config(["$httpProvider", function($httpProvider) {
    $httpProvider.interceptors.push("sessionExpiryInterceptor");
}]);
app.component("sessionExpiredNotice", sessionExpiredNoticeComponent);

import { LocalesController } from "../../controllers/common/locales.controller.js";
import { ErrorController } from "../../controllers/teacher/error.controller.js";
import { VoidController } from "../../controllers/common/void.controller.js";
import { CasesController } from "../../controllers/teacher/cases.controller.js";
// The shell's profile link; the profile page is React's since #1583.
import { TeacherShellProfileController }
    from "../../controllers/common/teacher-shell-profile.controller.js";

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
app.controller("CasesController",
    ["$scope", "$routeParams", "$window", "$translate", "toast",
        "CasesCatalogService", "LanguageCatalogService", "UserProfileService",
        "CasePublicationNoticeService", CasesController]);
app.controller("ErrorController", 
    ["$scope", "$window", "$routeParams",
        ErrorController]);
app.controller("VoidController", [VoidController]);
app.controller("TeacherShellProfileController",
    ["$scope", "UserProfileService", TeacherShellProfileController]);

import tooltipDirective from   '../../directives/tooltip.directive.js';

app.directive("tooltip", ["$translate", "$timeout", tooltipDirective]);

import caseAuthorEditorComponent from "../../components/case-author-editor.component.js";
import caseFormEditorComponent from "../../components/case-form-editor.component.js";
import caseAttachedDocumentsEditorComponent
    from "../../components/case-attached-documents-editor.component.js";
import caseAnalysisOptionsComponent from "../../components/case-analysis-options.component.js";
import caseRightsEditorComponent from "../../components/case-rights-editor.component.js";
import tagSelectorComponent from "../../components/tag-selector.component.js";
import teacherToastComponent from "../../components/teacher-toast.component.js";

app.component("caseAuthorEditor", caseAuthorEditorComponent);
app.component("caseFormEditor", caseFormEditorComponent);
app.component("caseAttachedDocumentsEditor", caseAttachedDocumentsEditorComponent);
app.component("caseAnalysisOptions", caseAnalysisOptionsComponent);
app.component("caseRightsEditor", caseRightsEditorComponent);
app.component("tagSelector", tagSelectorComponent);
app.component("toast", teacherToastComponent);
