// Redirects from AngularJS hash routes to the React teacher app (#1511, epic
// #1501): the React URL of a ported route, its registration as an ngRoute
// route that leaves the page, and the AngularJS routes, of which the activity
// dashboard (#1535), the designs area (#1561), the Activities page (#1579),
// the reports page (#1580), the launch wizard (#1581), the profile page (#1583),
// the home (#1584), the case library (#1604) and the case forms (#1608) are
// ported.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    REACT_ROUTE_REDIRECTS,
    buildReactUrl,
    designViewerUrl,
    designsLibraryUrl,
    newDesignUrl,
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
        const caseEditor = { templateUrl: "static/views/teacher/cases.edit.html" };
        provider.when("/cases/:id/edit", caseEditor);

        registerReactRouteRedirects(provider, [{ angularRoute: "/", reactRoute: "/" }], () => {});

        assert.equal(provider.routes.get("/cases/:id/edit"), caseEditor);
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

describe("the designs area's URLs", () => {
    it("are the React library, create page and viewer, with their query", () => {
        assert.equal(designsLibraryUrl(), "/teacher/designs");
        assert.equal(designsLibraryUrl({ status: "errors" }), "/teacher/designs?status=errors");
        assert.equal(designsLibraryUrl({ tab: "archived" }), "/teacher/designs?tab=archived");
        assert.equal(newDesignUrl(), "/teacher/designs/new");
        assert.equal(newDesignUrl({ caseId: 7 }), "/teacher/designs/new?caseId=7");
        assert.equal(designViewerUrl(42), "/teacher/designs/42");
        assert.equal(designViewerUrl("7"), "/teacher/designs/7");
    });
});

const PORTED_ROUTES = ["/", "/activities", "/activities/new", "/activities/new/:designId", "/activities/:id",
    "/activities/:id/reports", "/designs", "/designs/new", "/designs/:id", "/designs/:id/edit", "/profile", "/cases",
    "/cases/new", "/cases/:id/edit", "/cases/:id"];

describe("the teacher routes", () => {
    it("port the home, the Activities page, the launch wizard, the activity dashboard, the reports page, the designs area, the profile and the cases pages to React", () => {
        assert.deepEqual(REACT_ROUTE_REDIRECTS,
            PORTED_ROUTES.map(route => ({ angularRoute: route, reactRoute: route })));
        assert.ok(Object.isFrozen(REACT_ROUTE_REDIRECTS));
        assert.ok(REACT_ROUTE_REDIRECTS.every(entry => Object.isFrozen(entry)));

        const provider = fakeRouteProvider();
        TeacherRouter(provider);

        const redirected = [...provider.routes]
            .filter(([, route]) => typeof route?.redirectTo === "function")
            .map(([path]) => path);
        assert.deepEqual(redirected, PORTED_ROUTES);
        for (const path of PORTED_ROUTES) {
            assert.equal(provider.routes.get(path).templateUrl, undefined, path);
        }
    });

    it("send the designs area's AngularJS URLs to React, with their query", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        TeacherRouter(provider);
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        const follow = (path, search) => {
            const { route, params } = routeFor(provider, path);
            followRoute(route, params, search);
        };
        follow("/designs", { tab: "archived", q: "ética" });
        follow("/designs", { status: "errors" });
        follow("/designs/new", { caseId: "7" });
        follow("/designs/42");
        follow("/designs/42/edit");
        assert.deepEqual(visited, [
            "/teacher/designs?tab=archived&q=%C3%A9tica",
            "/teacher/designs?status=errors",
            "/teacher/designs/new?caseId=7",
            "/teacher/designs/42",
            "/teacher/designs/42/edit",
        ]);
    });

    it("send /home#!/activities to the React Activities page, with its query", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        TeacherRouter(provider);
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        const follow = (path, search) => {
            const { pattern, route, params } = routeFor(provider, path);
            assert.equal(pattern, "/activities");
            followRoute(route, params, search);
        };
        follow("/activities");
        follow("/activities", { tab: "finished" });
        follow("/activities", { tab: "archived", q: "ética" });
        follow("/activities", { status: "not-started" });
        assert.deepEqual(visited, [
            "/teacher/activities",
            "/teacher/activities?tab=finished",
            "/teacher/activities?tab=archived&q=%C3%A9tica",
            "/teacher/activities?status=not-started",
        ]);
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

    it("send /home#!/activities/:id/reports to the React reports page", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        TeacherRouter(provider);
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        // The AngularJS route was /activities/:session_id/reports; ngRoute
        // matches the same URLs with the redirect's `:id`.
        const reports = routeFor(provider, "/activities/12/reports");
        assert.equal(reports.pattern, "/activities/:id/reports");
        assert.equal(reports.route.templateUrl, undefined);
        followRoute(reports.route, reports.params);
        assert.deepEqual(visited, ["/teacher/activities/12/reports"]);
    });

    it("send the launch wizard's AngularJS URLs to React, with their query (#1581)", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        TeacherRouter(provider);
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        const follow = (path, search) => {
            const { pattern, route, params } = routeFor(provider, path);
            followRoute(route, params, search);
            return pattern;
        };
        assert.equal(follow("/activities/new"), "/activities/new");
        assert.equal(follow("/activities/new", { step: "2" }), "/activities/new");
        assert.equal(follow("/activities/new/42"), "/activities/new/:designId");
        assert.equal(follow("/activities/new/42", { step: "1" }), "/activities/new/:designId");
        assert.deepEqual(visited, [
            "/teacher/activities/new",
            "/teacher/activities/new?step=2",
            "/teacher/activities/new/42",
            "/teacher/activities/new/42?step=1",
        ]);
    });

    it("send /home#!/ to the React home, with its query (#1584)", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        TeacherRouter(provider);
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        const home = routeFor(provider, "/");
        assert.equal(home.pattern, "/");
        assert.equal(home.route.templateUrl, undefined);
        followRoute(home.route, home.params);
        followRoute(home.route, home.params, { from: "mail" });
        assert.deepEqual(visited, ["/teacher/", "/teacher/?from=mail"]);
        // Only the error pages stay in AngularJS.
        assert.equal(routeFor(provider, "/error/404").pattern, "/error/:errorCode");
        assert.equal(typeof routeFor(provider, "/error/404").route.templateUrl, "function");
    });

    it("send /home#!/cases to the React case library, with its query (#1604)", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        TeacherRouter(provider);
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        const follow = (path, search) => {
            const { pattern, route, params } = routeFor(provider, path);
            assert.equal(pattern, "/cases");
            assert.equal(route.templateUrl, undefined);
            followRoute(route, params, search);
        };
        follow("/cases");
        follow("/cases", { tab: "archived" });
        follow("/cases", { status: "in-use", q: "ética" });
        assert.deepEqual(visited, [
            "/teacher/cases",
            "/teacher/cases?tab=archived",
            "/teacher/cases?status=in-use&q=%C3%A9tica",
        ]);
    });

    it("send the case forms to the React pages, with their query (#1608)", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        TeacherRouter(provider);
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        const follow = (path, search) => {
            const { pattern, route, params } = routeFor(provider, path);
            assert.equal(route.templateUrl, undefined, path);
            followRoute(route, params, search);
            return pattern;
        };
        // `/cases/new` keeps its redirect, though `/cases/:id` matches it too.
        assert.equal(follow("/cases/new"), "/cases/new");
        assert.equal(follow("/cases/42/edit"), "/cases/:id/edit");
        assert.equal(follow("/cases/42/edit", { from: "mail" }), "/cases/:id/edit");
        assert.deepEqual(visited, [
            "/teacher/cases/new",
            "/teacher/cases/42/edit",
            "/teacher/cases/42/edit?from=mail",
        ]);
    });

    it("send /home#!/cases/:id to the React case view (#1606)", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        TeacherRouter(provider);
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        const view = routeFor(provider, "/cases/42");
        assert.equal(view.pattern, "/cases/:id");
        assert.equal(view.route.templateUrl, undefined);
        followRoute(view.route, view.params);
        followRoute(view.route, { id: "not-a-case" });
        assert.deepEqual(visited, ["/teacher/cases/42", "/teacher/cases/not-a-case"]);

        // `/cases/new` keeps its own redirect, registered before the view's,
        // and `/cases/:id` does not match an editor's URL.
        assert.equal(routeFor(provider, "/cases/new").pattern, "/cases/new");
        assert.equal(routeFor(provider, "/cases/42/edit").pattern, "/cases/:id/edit");
        assert.deepEqual(visited, ["/teacher/cases/42", "/teacher/cases/not-a-case"]);
    });

    it("send /home#!/profile to the React profile page (#1583)", () => {
        const provider = fakeRouteProvider();
        const visited = [];
        TeacherRouter(provider);
        registerReactRouteRedirects(provider, REACT_ROUTE_REDIRECTS, url => visited.push(url));

        const profile = routeFor(provider, "/profile");
        assert.equal(profile.pattern, "/profile");
        assert.equal(profile.route.templateUrl, undefined);
        followRoute(profile.route, profile.params);
        assert.deepEqual(visited, ["/teacher/profile"]);
    });

    it("leave /activities/:id to the dashboard's redirect", () => {
        const provider = fakeRouteProvider();
        TeacherRouter(provider);

        const dashboard = routeFor(provider, "/activities/12");
        assert.equal(dashboard.pattern, "/activities/:id");
        assert.deepEqual(dashboard.params, { id: "12" });
        assert.equal(typeof dashboard.route.redirectTo, "function");
    });
});
