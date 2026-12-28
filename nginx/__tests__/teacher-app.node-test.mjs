// The React teacher app under /teacher/ (#1507, epic #1501). Both NGINX
// configurations put it behind the session check that /home has. In
// production ethicapp serves the build, through the same location as /home;
// dev.conf proxies it to the Vite dev server in the ethicapp container, with
// the WebSocket upgrade that Vite's HMR client opens at /teacher/.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CONFIGS, findAll, readConfig, selectLocation, serverLocations } from "./nginx-locations.mjs";

const TEACHER_APP_URIS = [
    "/teacher/",
    "/teacher/activities/42/dashboard",
    "/teacher/assets/index-AbC123.js",
    "/teacher/src/App.jsx",
    "/teacher/@vite/client",
];

const UPSTREAMS = {
    "default.conf.template": "http://$ethicapp_backend",
    "dev.conf":              "http://$ethicapp_teacher_frontend",
};

function directiveArgs(location, name) {
    return location.directives.filter(directive => directive.name === name).map(directive => directive.args);
}

function proxyHeader(location, header) {
    return directiveArgs(location, "proxy_set_header").find(([name]) => name === header)?.[1];
}

for (const config of CONFIGS) {
    describe(`${config}: the teacher app`, () => {
        const locations = serverLocations(config);

        for (const uri of TEACHER_APP_URIS) {
            it(`checks the session for ${uri} as for /home, and proxies it`, () => {
                const location = selectLocation(locations, uri);
                assert.ok(location, `no location for ${uri}`);
                const where = `location ${location.modifier} ${location.pattern}`;
                assert.deepEqual(directiveArgs(location, "auth_request"), [["/_auth_check"]], where);
                assert.deepEqual(directiveArgs(location, "error_page")[0], ["401", "=", "@auth_redirect"], where);
                assert.deepEqual(directiveArgs(location, "proxy_pass"), [[UPSTREAMS[config]]], where);
                assert.equal(proxyHeader(location, "X-User-Id"), "$auth_user_id", where);
                assert.equal(proxyHeader(location, "X-User-Role"), "$auth_user_role", where);

                const home = selectLocation(locations, "/home");
                assert.deepEqual(directiveArgs(location, "auth_request"), directiveArgs(home, "auth_request"));
                assert.deepEqual(directiveArgs(location, "error_page"), directiveArgs(home, "error_page"));
            });
        }
    });
}

describe("dev.conf: the teacher app's dev server", () => {
    it("is the ethicapp container's Vite dev server on port 5176", () => {
        const sets = findAll(readConfig("dev.conf"), "set").map(directive => directive.args);
        assert.deepEqual(sets.find(([name]) => name === "$ethicapp_teacher_frontend"),
            ["$ethicapp_teacher_frontend", "ethicapp:5176"]);
    });

    it("passes the WebSocket upgrade through for HMR", () => {
        const location = selectLocation(serverLocations("dev.conf"), "/teacher/");
        assert.deepEqual(directiveArgs(location, "proxy_http_version"), [["1.1"]]);
        assert.equal(proxyHeader(location, "Upgrade"), "$http_upgrade");
        assert.equal(proxyHeader(location, "Connection"), "$connection_upgrade");
    });
});
