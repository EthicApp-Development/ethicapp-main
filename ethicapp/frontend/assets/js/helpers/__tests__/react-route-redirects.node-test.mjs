// Redirects from AngularJS hash routes to the React teacher app (#1511, epic
// #1501): the React URL of a ported route, its registration as an ngRoute
// route that leaves the page, and the AngularJS routes, of which the activity
// dashboard is ported (#1535).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    REACT_ROUTE_REDIRECTS,
    activityDashboardUrl,
    buildReactUrl,
    registerReactRouteRedirects,
} from "../react-route-redirects.js";
import { TeacherRouter } from "../../modules/teacher/teacher-routes.js";

// ngRoute's $routeProvider as far as these tests need it: it keeps one route
// definition per path (`routes[path] = ...`), so a later `when` for the same
// path replaces the earlier definition.
function fakeRouteProvider() {
    const routes = new Map();
    const provider = {
        routes,
        when(path, route) {
            routes.set(path, route);
            return provider;
        },
        otherwise(route) {
            routes.set(null, route);
            return provider;
        },
    };
    return provider;
}

// The route ngRoute gives `path`: the first one, in the order they were
// first registered, whose pattern matches.
function routeFor(provider, path) {
    for (const [pattern, route] of provider.routes) {
        if (pattern === null) {
            continue;
        }
        const names = [];
        const source = pattern.replace(/:(\w+)/g, (match, name) => {
            names.push(name);
            return "([^/]+)";
        });
        const match = new RegExp(`^${source}$`).exec(path);
        if (match) {
            const params = Object.fromEntries(names.map((name, index) => [name, match[index + 1]]));
            return { pattern, route, params };
        }
    }
    return null;
}

// What ngRoute does with a route's function `redirectTo` on a route change.
function followRoute(route, pathParams = {}, search = {}) {
    return route.redirectTo(pathParams, "/ignored", search);
}

describe("buildReactUrl", () => {
    it("puts the route below /teacher/", () => {
        assert.equal(buildReactUrl("/"), "/teacher/");
        assert.equal(buildReactUrl("/designs"), "/teacher/designs");
    });

    it("fills the named parameters, encoded", () => {
        assert.equal(
            buildReactUrl("/activities/:id/reports", { id: "42" }),
            "/teacher/activities/42/reports"
        );
        assert.equal(buildReactUrl("/cases/:id", { id: "a b/c" }), "/teacher/cases/a%20b%2Fc");
        assert.equal(buildReactUrl("/activities/new/:designId?", {}), "/teacher/activities/new/");
    });

    it("keeps the AngularJS query", () => {
        assert.equal(
            buildReactUrl("/designs", {}, { tab: "archived", q: "ética" }),
            "/teacher/designs?tab=archived&q=%C3%A9tica"
        );
        assert.equal(
            buildReactUrl("/cases", {}, { status: ["draft", "public"], flag: true, off: false }),
            "/teacher/cases?status=draft&status=public&flag="
        );
    });

    it("refuses a route that does not start with /", () => {
        assert.throws(() => buildReactUrl("designs"), TypeError);
        assert.throws(() => buildReactUrl(undefined), TypeError);
    });
});

describe("registerReactRouteRedirects", () => {
    it("replaces the AngularJS route with one that leaves for the React URL", () => {
        const provider = fakeRouteProvider();
        provider.when("/designs/:id", { templateUrl: "static/views/teacher/design.view.html" });
        const visited = [];

        registerReactRouteRedirects(
            provider,
            [{ angularRoute: "/designs/:id", reactRoute: "/designs/:id" }],
            (url) => visited.push(url)
        );

        const route = provider.routes.get("/designs/:id");
        assert.equal(route.templateUrl, undefined);
        assert.equal(route.template, "");
        // No URL for ngRoute: the page itself leaves.
        assert.equal(followRoute(route, { id: "7" }, { tab: "phases" }), undefined);
        assert.deepEqual(visited, ["/teacher/designs/7?tab=phases"]);
    });

    it("leaves the other routes as they are", () => {
        const provider = fakeRouteProvider();
        const cases = { templateUrl: "static/views/teacher/cases.index.html" };
        provider.when("/cases", cases);

        registerReactRouteRedirects(provider, [{ angularRoute: "/", reactRoute: "/" }], () => {});

        assert.equal(provider.routes.get("/cases"), cases);
        assert.equal(typeof provider.routes.get("/").redirectTo, "function");
    });

    it("fails when the app loads for an invalid React route", () => {
        assert.throws(
            () => registerReactRouteRedirects(
                fakeRouteProvider(),
                [{ angularRoute: "/designs", reactRoute: "designs" }],
                () => {}
            ),
            TypeError
        );
    });
});

describe("activityDashboardUrl", () => {
    it("is the React dashboard of the activity", () => {
        assert.equal(activityDashboardUrl(42), "/teacher/activities/42");
        assert.equal(activityDashboardUrl("7"), "/teacher/activities/7");
    });
});

describe("the teacher routes", () => {
    it("port the activity dashboard to React", () => {
        assert.deepEqual(REACT_ROUTE_REDIRECTS,
            [{ angularRoute: "/activities/:id", reactRoute: "/activities/:id" }]);
        assert.ok(Object.isFrozen(REACT_ROUTE_REDIRECTS));
        assert.ok(REACT_ROUTE_REDIRECTS.every(entry => Object.isFrozen(entry)));

        const provider = fakeRouteProvider();
        TeacherRouter(provider);

        const redirected = [...provider.routes]
            .filter(([, route]) => typeof route?.redirectTo === "function")
            .map(([path]) => path);
        assert.deepEqual(redirected, ["/activities/:id"]);
        assert.ok(provider.routes.get("/designs").templateUrl);
    });

    it("send /home#!/activities/:id to the React dashboard, with its query", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        // The navigation of the real router, `window.location.replace`, is
        // swapped for a recorder.
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        followRoute(provider.routes.get("/activities/:id"), { id: "42" });
        followRoute(provider.routes.get("/activities/:id"), { id: "42" }, { tab: "design" });
        assert.deepEqual(visited, ["/teacher/activities/42", "/teacher/activities/42?tab=design"]);
    });

    it("keep the launch wizard and the reports page in AngularJS", () => {
        const provider = fakeRouteProvider();
        TeacherRouter(provider);

        assert.equal(routeFor(provider, "/activities/new").route.templateUrl,
            "static/views/teacher/activity.new.html");
        assert.equal(routeFor(provider, "/activities/new/3").route.templateUrl,
            "static/views/teacher/activity.new.html");
        assert.equal(routeFor(provider, "/activities/12/reports").route.templateUrl,
            "static/views/teacher/activity.reports.html");

        const dashboard = routeFor(provider, "/activities/12");
        assert.equal(dashboard.pattern, "/activities/:id");
        assert.deepEqual(dashboard.params, { id: "12" });
        assert.equal(typeof dashboard.route.redirectTo, "function");
    });
});
