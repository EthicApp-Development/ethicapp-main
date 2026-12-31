import {
    REACT_ROUTE_REDIRECTS,
    registerReactRouteRedirects,
} from "../../helpers/react-route-redirects.js";

function TeacherRouter($routeProvider) {
    $routeProvider
        .when('/error/:errorCode/:backSteps', {
            templateUrl: function(params) {
              return 'static/views/teacher/error.' + params.errorCode + '.html';
            },
            controller: 'ErrorController'
          })
          .otherwise({
            redirectTo: '/error/404'
          })        
        .when('/error/:errorCode', {
            templateUrl: function(params) {
              return 'static/views/teacher/error.' + params.errorCode + '.html';
            },
            controller: 'ErrorController'
          })
          .otherwise({
            redirectTo: '/error/404'
          })
        .otherwise({
            redirectTo: '/error/404'
        });

    // Routes ported to the React teacher app leave for /teacher/ (#1511):
    // the home, `/` (#1584), the Activities page, `/activities` (#1579), the
    // launch wizard,
    // `/activities/new` and `/activities/new/:designId` (#1581), the
    // activity dashboard, `/activities/:id` (#1535), its reports page,
    // `/activities/:id/reports` (#1580), and the designs area, `/designs`,
    // `/designs/new`, `/designs/:id` and
    // `/designs/:id/edit` (#1561), the profile page, `/profile` (#1583), the
    // case library, `/cases` (#1604), a case's view, `/cases/:id` (#1606), and
    // the case forms, `/cases/new` and `/cases/:id/edit` (#1608). Registered
    // last, so that each replaces the AngularJS route of its path. ngRoute
    // takes the first route that matches, so the wizard's come before the
    // dashboard's, and the new case page's before the case view's.
    registerReactRouteRedirects($routeProvider, REACT_ROUTE_REDIRECTS,
        (url) => window.location.replace(url));
};

export { TeacherRouter };
