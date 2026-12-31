import { LanguageCatalogService } from "../../services/language-catalog.service.js";
import UserProfileService from "../../services/user-profile.service.js";
import { guardTranslationInstant } from "../../helpers/translation-id-guard.js";
import {
    SessionExpiryService,
    sessionExpiredNoticeComponent,
    sessionExpiryInterceptor
} from "../../services/session-expiry.service.js";

// ngSanitize serves angular-translate's "sanitizeParameters" strategy below.
var app = angular.module("TeacherApp", ["ngSanitize",
    "pascalprecht.translate",
    "ngRoute"]
);

app.factory("UserProfileService", ["$http", UserProfileService])
    .factory("LanguageCatalogService", [LanguageCatalogService]);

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
// The shell's profile link; the profile page is React's since #1583.
import { TeacherShellProfileController }
    from "../../controllers/common/teacher-shell-profile.controller.js";

import { TeacherRouter } from "./teacher-routes.js";
app.config(TeacherRouter);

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
app.controller("ErrorController", 
    ["$scope", "$window", "$routeParams",
        ErrorController]);
app.controller("VoidController", [VoidController]);
app.controller("TeacherShellProfileController",
    ["$scope", "UserProfileService", TeacherShellProfileController]);
