import {
    REACT_ROUTE_REDIRECTS,
    registerReactRouteRedirects,
} from "../../helpers/react-route-redirects.js";

function TeacherRouter($routeProvider) {
    $routeProvider
        .when('/cases/new', {
            templateUrl: 'static/views/teacher/cases.new.html',
        })
        .when('/cases/:id', {
            templateUrl: 'static/views/teacher/cases.view.html',
        })
        .when('/cases/:id/edit', {
            templateUrl: 'static/views/teacher/cases.edit.html',
        })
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
    // `/designs/:id/edit` (#1561), the profile page, `/profile` (#1583), and
    // the case library, `/cases` (#1604). Registered last, so that each replaces
    // the AngularJS route of its path. ngRoute takes the first route that
    // matches, so the wizard's come before the dashboard's.
    registerReactRouteRedirects($routeProvider, REACT_ROUTE_REDIRECTS,
        (url) => window.location.replace(url));
};

export { TeacherRouter };
