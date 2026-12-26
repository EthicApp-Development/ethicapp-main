// The takeout import upload route at the NGINX edge (#1468, epic #1460).
// POST /takeout/imports carries a package of up to
// ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES, which ethicapp enforces with 413
// PACKAGE_TOO_LARGE. For both configurations, NGINX selects a location of its
// own for that route only, in any letter case and with a trailing slash, as
// Express matches it; proxies it like the general ethicapp location, behind
// the same session check; and allows the limit plus a margin for the
// multipart framing, while the server keeps 20m for every other route. A
// larger body gets NGINX's 413 with ethicapp's code. The internal session
// check does not apply the server's 20m to the request's body.
//
// The production template takes the body size from the entrypoint, which
// derives it from the same variable with nginx/lib/takeout-import-body-size.sh.
// The library is run here with `sh` and compared with ethicapp's own reading
// of the variable; the template is rendered here as envsubst renders it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import {
    CONFIGS, findAll, parse, readConfig, selectLocation, serverLocations, tokenize,
} from "./nginx-locations.mjs";
import {
    DEFAULT_MAX_PACKAGE_BYTES,
    resolveMaxPackageBytes,
} from "../../ethicapp/backend/services/takeout-import/import-package-size.js";

const NGINX_DIR = new URL("../", import.meta.url);
const LIBRARY = new URL("lib/takeout-import-body-size.sh", NGINX_DIR);
const ENTRYPOINT = new URL("docker-entrypoint.d/40-select-maintenance-config.sh", NGINX_DIR);
const TEMPLATE = new URL("conf.d/default.conf.template", NGINX_DIR);
const COMPOSE = new URL("../docker-compose.yml", NGINX_DIR);
const CONTRACT = new URL("../deploy/env.contract.yml", NGINX_DIR);

const VARIABLE = "ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES";
const UPLOAD_PATTERN = "^/takeout/imports/?$";
const TOO_LARGE_LOCATION = "@takeout_import_too_large";
const MIB = 1024 * 1024;

const library = fs.readFileSync(LIBRARY, "utf8");

function libraryConstant(name) {
    const match = library.match(new RegExp(`^${name}=(\\d+)$`, "mu"));
    assert.ok(match, `${name} is not set in the library`);
    return Number(match[1]);
}

const DEFAULT_MAX_BYTES = libraryConstant("TAKEOUT_IMPORT_DEFAULT_MAX_BYTES");
const MARGIN_BYTES = libraryConstant("TAKEOUT_IMPORT_BODY_MARGIN_BYTES");

function runLibrary(script, ...args) {
    const result = spawnSync("sh", ["-c", `. "$0"; ${script}`, LIBRARY.pathname, ...args], {
        encoding: "utf8",
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function resolveInShell(value) {
    return runLibrary("resolve_takeout_import_max_bytes \"$1\"", value);
}

function bodySizeInShell(maxBytes) {
    return runLibrary("takeout_import_body_size \"$1\"", String(maxBytes));
}

// An NGINX size: bytes, or a number with k or m.
function sizeInBytes(size) {
    const match = /^(\d+)([km]?)$/iu.exec(size);
    assert.ok(match, `${size} is not an NGINX size`);
    const unit = { "": 1, k: 1024, m: MIB }[match[2].toLowerCase()];
    return Number(match[1]) * unit;
}

function argsOf(directives, name) {
    return directives.filter(child => child.name === name).map(child => child.args);
}

function headers(directives) {
    return Object.fromEntries(directives
        .filter(child => child.name === "add_header")
        .map(child => [child.args[0], child.args.slice(1)]));
}

function namedLocation(directives, name) {
    const [server] = findAll(directives, "server");
    return server.children.find(child => child.name === "location" && child.args[0] === name);
}

// The template with the entrypoint's variables substituted, as envsubst does
// with the list the entrypoint gives it.
function renderTemplate(values) {
    const text = fs.readFileSync(TEMPLATE, "utf8")
        .replace(/\$\{([A-Z0-9_]+)\}/gu, (whole, name) => (Object.hasOwn(values, name) ? values[name] : whole));
    return parse(tokenize(text));
}

function renderedValues(variableValue) {
    const maxBytes = resolveInShell(variableValue).stdout.trim();
    return {
        ETHICAPP_NODE_PORT:                "8501",
        PORT:                              "8502",
        ETHICAPP_STUDENT_NODE_PORT:        "8503",
        MNG_PORT:                          "8504",
        [VARIABLE]:                        maxBytes,
        TAKEOUT_IMPORT_BODY_SIZE:          bodySizeInShell(maxBytes).stdout.trim(),
    };
}

function renderedUploadLocation(server) {
    return server.children.find(child => child.name === "location"
        && child.args[0] === "~*" && child.args[1] === UPLOAD_PATTERN);
}

describe("ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES in the NGINX entrypoint library", () => {
    it("has ethicapp's default and a 1 MiB margin", () => {
        assert.equal(DEFAULT_MAX_BYTES, DEFAULT_MAX_PACKAGE_BYTES);
        assert.equal(DEFAULT_MAX_BYTES, 100 * MIB);
        assert.equal(MARGIN_BYTES, MIB);
    });

    for (const [value, expected] of [
        ["", DEFAULT_MAX_BYTES],
        ["   ", DEFAULT_MAX_BYTES],
        ["104857600", 104857600],
        ["52428800", 52428800],
        [" 209715200 ", 209715200],
        ["\t1048576\n", 1048576],
        ["0100", 100],
        ["1", 1],
        ["9007199254740991", 9007199254740991],
    ]) {
        it(`reads ${JSON.stringify(value)} as ${expected}, as ethicapp does`, () => {
            assert.deepEqual(resolveInShell(value), { status: 0, stdout: `${expected}\n`, stderr: "" });
            assert.equal(resolveMaxPackageBytes(value, { warn() {} }), expected);
        });
    }

    for (const value of [
        "0", "000", "-1", "+5", "1.5", "1e6", "0x10", "100m", "100MB", "12 34", "abc",
        "9007199254740992", "99999999999999999999", "1;", "$((1+1))", "${HOME}",
    ]) {
        it(`falls back to the default for ${JSON.stringify(value)}, and fails so the entrypoint warns`, () => {
            assert.deepEqual(resolveInShell(value), { status: 1, stdout: `${DEFAULT_MAX_BYTES}\n`, stderr: "" });
            const warnings = [];
            assert.equal(resolveMaxPackageBytes(value, { warn: message => warnings.push(message) }),
                DEFAULT_MAX_BYTES);
            assert.equal(warnings.length, 1);
        });
    }

    for (const maxBytes of [1, 52428800, DEFAULT_MAX_BYTES, 9007199254740991]) {
        it(`gives a body size of ${maxBytes} plus the margin`, () => {
            assert.deepEqual(bodySizeInShell(maxBytes), {
                status: 0, stdout: `${BigInt(maxBytes) + BigInt(MARGIN_BYTES)}\n`, stderr: "",
            });
        });
    }
});

describe("the entrypoint renders the takeout import body size", () => {
    const script = fs.readFileSync(ENTRYPOINT, "utf8");
    const dockerfile = fs.readFileSync(new URL("Dockerfile", NGINX_DIR), "utf8");

    it("sources the library from where the image installs it", () => {
        assert.match(script, /^\. \/usr\/local\/lib\/ethicapp-nginx\/takeout-import-body-size\.sh$/mu);
        assert.match(dockerfile, /^COPY lib \/usr\/local\/lib\/ethicapp-nginx$/mu);
    });

    it("warns about an invalid value, naming the variable, and uses what the library printed", () => {
        assert.match(script, /if ! ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES="\$\(resolve_takeout_import_max_bytes "\$\{ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES:-\}"\)"; then\n\s+echo "ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES is not a positive integer;[^]*?>&2\nfi/u);
        assert.match(script, /^TAKEOUT_IMPORT_BODY_SIZE="\$\(takeout_import_body_size "\$ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES"\)"$/mu);
        assert.match(script, /^export ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES TAKEOUT_IMPORT_BODY_SIZE$/mu);
    });

    it("substitutes every variable of the template, and only those", () => {
        const rendering = script.match(/envsubst '([^']*)' \\\n\s+< \/etc\/nginx\/default\.conf\.template/u);
        assert.ok(rendering, "the entrypoint does not render default.conf.template");
        const substituted = rendering[1].split(/\s+/u).sort();
        const template = fs.readFileSync(TEMPLATE, "utf8");
        const used = [...new Set([...template.matchAll(/\$\{([A-Z0-9_]+)\}/gu)].map(match => `\${${match[1]}}`))].sort();
        assert.deepEqual(substituted, used);
        assert.ok(used.includes("${TAKEOUT_IMPORT_BODY_SIZE}"));
        assert.ok(used.includes(`\${${VARIABLE}}`));
    });
});

describe("the takeout import upload location", () => {
    const uploadPaths = [
        "/takeout/imports",
        "/takeout/imports/",
        "/Takeout/Imports",
        "/TAKEOUT/IMPORTS/",
    ];
    const otherPaths = [
        "/takeout/imports/latest",
        "/takeout/imports/x",
        "/takeout/importsx",
        "/takeout/import",
        "/takeout",
        "/takeout/",
        "/home",
        "/x/takeout/imports",
    ];

    for (const config of CONFIGS) {
        describe(config, () => {
            const locations = serverLocations(config);
            const upload = locations.find(location => location.modifier === "~*"
                && location.pattern === UPLOAD_PATTERN);
            const general = locations.find(location => location.modifier === "" && location.pattern === "/");

            it("has the upload location and the general location", () => {
                assert.ok(upload, `missing \`location ~* ${UPLOAD_PATTERN}\``);
                assert.ok(general, "missing `location /`");
            });

            for (const uri of uploadPaths) {
                it(`selects the upload location for ${uri}`, () => {
                    assert.equal(selectLocation(locations, uri), upload);
                });
            }

            for (const uri of otherPaths) {
                it(`leaves ${uri} to another location`, () => {
                    assert.notEqual(selectLocation(locations, uri), upload);
                });
            }

            it("leaves GET /takeout/imports/latest and the takeout export to the general location", () => {
                assert.equal(selectLocation(locations, "/takeout/imports/latest"), general);
                assert.equal(selectLocation(locations, "/takeout"), general);
            });

            it("checks the session and proxies like the general location", () => {
                for (const name of ["auth_request", "proxy_pass", "proxy_http_version", "proxy_set_header"]) {
                    assert.deepEqual(argsOf(upload.directives, name), argsOf(general.directives, name), name);
                }
                assert.deepEqual(headers(upload.directives), headers(general.directives));
                const errorPages = argsOf(upload.directives, "error_page");
                for (const errorPage of argsOf(general.directives, "error_page")) {
                    assert.ok(errorPages.some(args => JSON.stringify(args) === JSON.stringify(errorPage)),
                        `missing error_page ${errorPage.join(" ")}`);
                }
                assert.deepEqual(headers(upload.directives)["Set-Cookie"], ["$auth_session_cookie", "always"]);
            });

            it("answers NGINX's 413 from the JSON location", () => {
                assert.ok(argsOf(upload.directives, "error_page")
                    .some(args => JSON.stringify(args) === JSON.stringify(["413", "=", TOO_LARGE_LOCATION])));
            });

            it("streams the body to ethicapp with timeouts for a slow upload", () => {
                assert.deepEqual(argsOf(upload.directives, "proxy_request_buffering"), [["off"]]);
                for (const name of ["client_body_timeout", "proxy_send_timeout", "proxy_read_timeout"]) {
                    const [args] = argsOf(upload.directives, name);
                    assert.ok(args, `missing ${name}`);
                    assert.equal(args.length, 1);
                    const seconds = Number(args[0].replace(/s$/u, ""));
                    assert.ok(seconds >= 120, `${name} ${args[0]} is shorter than 120s`);
                }
            });

            it("keeps 20m on the server and raises it on no other route", () => {
                const [server] = findAll(readConfig(config), "server");
                assert.deepEqual(argsOf(server.children, "client_max_body_size"), [["20m"]]);
                const others = locations.filter(location => location !== upload
                    && location.pattern !== "/_auth_check"
                    && argsOf(location.directives, "client_max_body_size").length > 0);
                assert.deepEqual(others.map(location => location.pattern), []);
            });

            // The session check subrequest shares the request's Content-Length,
            // and NGINX checks it against the check's own location: with the
            // server's 20m, it refused every package over 20 MB with an HTML
            // 413 before the upload location's limit mattered.
            it("lets the internal session check pass any body the request's location allows", () => {
                const check = locations.find(location => location.modifier === "="
                    && location.pattern === "/_auth_check");
                assert.ok(check, "missing `location = /_auth_check`");
                assert.deepEqual(argsOf(check.directives, "internal"), [[]]);
                assert.deepEqual(argsOf(check.directives, "proxy_pass_request_body"), [["off"]]);
                assert.deepEqual(argsOf(check.directives, "client_max_body_size"), [["0"]]);
            });

            it("has a JSON 413 location with ethicapp's code", () => {
                const location = namedLocation(readConfig(config), TOO_LARGE_LOCATION);
                assert.ok(location, `missing \`location ${TOO_LARGE_LOCATION}\``);
                assert.deepEqual(argsOf(location.children, "default_type"), [["application/json"]]);
                assert.deepEqual(location.children.find(child => child.name === "types")?.children, []);
                assert.deepEqual(headers(location.children)["Cache-Control"], ["no-store", "always"]);
                const [[status, body]] = argsOf(location.children, "return");
                assert.equal(status, "413");
                assert.match(body, /^\{"error":"The package is larger than allowed\.","code":"PACKAGE_TOO_LARGE","maxBytes":/u);
            });
        });
    }

    describe("dev.conf", () => {
        const upload = serverLocations("dev.conf").find(location => location.pattern === UPLOAD_PATTERN);

        it("allows the default limit plus the margin", () => {
            const [[size]] = argsOf(upload.directives, "client_max_body_size");
            assert.equal(sizeInBytes(size), DEFAULT_MAX_BYTES + MARGIN_BYTES);
        });

        it("names the default limit in its 413", () => {
            const location = namedLocation(readConfig("dev.conf"), TOO_LARGE_LOCATION);
            const [[, body]] = argsOf(location.children, "return");
            assert.deepEqual(JSON.parse(body), {
                error:    "The package is larger than allowed.",
                code:     "PACKAGE_TOO_LARGE",
                maxBytes: DEFAULT_MAX_BYTES,
            });
        });
    });

    describe("default.conf.template, as the entrypoint renders it", () => {
        for (const [label, value, maxBytes] of [
            ["unset", "", DEFAULT_MAX_BYTES],
            ["50 MiB", "52428800", 52428800],
            ["200 MiB", "209715200", 209715200],
            ["an invalid value", "100MB", DEFAULT_MAX_BYTES],
        ]) {
            it(`allows the limit plus the margin and names the limit, with ${label}`, () => {
                const [server] = findAll(renderTemplate(renderedValues(value)), "server");
                const upload = renderedUploadLocation(server);
                assert.deepEqual(argsOf(upload.children, "client_max_body_size"), [[String(maxBytes + MARGIN_BYTES)]]);
                assert.deepEqual(argsOf(server.children, "client_max_body_size"), [["20m"]]);

                const tooLarge = namedLocation([server], TOO_LARGE_LOCATION);
                const [[, body]] = argsOf(tooLarge.children, "return");
                assert.deepEqual(JSON.parse(body), {
                    error: "The package is larger than allowed.",
                    code:  "PACKAGE_TOO_LARGE",
                    maxBytes,
                });
            });
        }
    });
});

describe("ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES reaches the nginx container", () => {
    it("is passed to the nginx service in docker-compose.yml with ethicapp's default", () => {
        const compose = fs.readFileSync(COMPOSE, "utf8");
        const nginxService = compose.match(/^ {2}nginx:\n((?: {4}.*\n|\s*\n)+)/mu);
        assert.ok(nginxService, "no nginx service in docker-compose.yml");
        assert.match(nginxService[1],
            new RegExp(`^ {6}- ${VARIABLE}=\\$\\{${VARIABLE}:-${DEFAULT_MAX_BYTES}\\}$`, "mu"));
    });

    it("lists nginx as a consumer in the contract and its projection", () => {
        const contract = fs.readFileSync(CONTRACT, "utf8");
        const entry = contract.match(new RegExp(`^ {2}${VARIABLE}:\\n((?: {4}.*\\n)+)`, "mu"));
        assert.ok(entry, `no ${VARIABLE} in the contract`);
        assert.match(entry[1], /^ {4}services: \[ethicapp, nginx\]$/mu);
        assert.match(entry[1], new RegExp(`^ {4}default: ${DEFAULT_MAX_BYTES}$`, "mu"));

        const projection = contract.match(/^ {2}nginx\/\.env:\n {4}service: nginx\n {4}variables:\n((?: {6}- .*\n)+)/mu);
        assert.ok(projection, "no nginx/.env projection in the contract");
        assert.match(projection[1], new RegExp(`^ {6}- ${VARIABLE}$`, "mu"));
    });
});
