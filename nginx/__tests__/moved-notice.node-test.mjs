// The notice of an installation that has moved (#1333). With
// NGINX_MOVED_TO_URL set, the NGINX edge answers `/` with a static page that
// names the new address and links to it, in both the production template and
// maintenance mode; every other path is answered as without it. The address
// must be a bare https origin with a lowercase host name, because it reaches
// the configuration and the page unescaped: the entrypoint refuses anything
// else and NGINX does not start.
//
// The validation is the shell function the entrypoint sources
// (nginx/lib/moved-to-url.sh), run here with `sh`. `npm run test:nginx-edge`
// checks the same behaviour against a running NGINX, including the container
// that refuses to start.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";

import {
    DEFAULT_INCLUDES, ROOT_LOCATION_INCLUDE, findAll, readConfig, selectLocation, serverLocations,
} from "./nginx-locations.mjs";

const NGINX_DIR = new URL("../", import.meta.url);
const LIBRARY = new URL("lib/moved-to-url.sh", NGINX_DIR);
const PAGE_TEMPLATE = new URL("static/moved/index.html.template", NGINX_DIR);
const ENTRYPOINT = new URL("docker-entrypoint.d/40-select-maintenance-config.sh", NGINX_DIR);
const DOCKERFILE = new URL("Dockerfile", NGINX_DIR);

const MOVED_INCLUDES = { [ROOT_LOCATION_INCLUDE]: "root-moved.conf" };
const MAINTENANCE_INCLUDES = { [ROOT_LOCATION_INCLUDE]: null };
const MAINTENANCE_MOVED_INCLUDES = { [ROOT_LOCATION_INCLUDE]: "root-moved-maintenance.conf" };
const NOTICE_ROOT = "/usr/share/nginx/html/moved";

function normalize(value) {
    const result = spawnSync("sh", ["-c", ". \"$0\"; normalize_moved_to_url \"$1\"", LIBRARY.pathname, value], {
        encoding: "utf8",
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function directive(location, name) {
    return location.directives.filter(child => child.name === name);
}

function headers(directives) {
    return Object.fromEntries(directives
        .filter(child => child.name === "add_header")
        .map(child => [child.args[0], child.args.slice(1)]));
}

// The notice location: the rendered page, never stored by a cache, and no
// redirect, rewrite or proxying.
function assertNoticeLocation(location) {
    assert.ok(location, "no location for /");
    assert.equal(location.modifier, "=");
    assert.deepEqual(directive(location, "root").map(child => child.args), [[NOTICE_ROOT]]);
    assert.deepEqual(directive(location, "try_files").map(child => child.args), [["/index.html", "=404"]]);
    assert.deepEqual(headers(location.directives)["Cache-Control"], ["no-store", "always"]);
    const names = location.directives.map(child => child.name);
    for (const forbidden of ["return", "rewrite", "proxy_pass", "alias", "add_header_inherit", "if"]) {
        assert.equal(names.includes(forbidden), false, `the notice must not use ${forbidden}`);
    }
}

describe("NGINX_MOVED_TO_URL validation", () => {
    for (const [value, origin] of [
        ["https://platform.ethicapp.info", "https://platform.ethicapp.info"],
        ["https://platform.ethicapp.info/", "https://platform.ethicapp.info"],
        ["https://ethicapp.example.org", "https://ethicapp.example.org"],
        ["https://edu-2.ethicapp.info/", "https://edu-2.ethicapp.info"],
    ]) {
        it(`accepts ${value} as ${origin}`, () => {
            assert.deepEqual(normalize(value), { status: 0, stdout: `${origin}\n`, stderr: "" });
        });
    }

    for (const [label, value] of [
        ["http", "http://platform.ethicapp.info"],
        ["no scheme", "platform.ethicapp.info"],
        ["a scheme in upper case", "HTTPS://platform.ethicapp.info"],
        ["a port", "https://platform.ethicapp.info:443"],
        ["a path", "https://platform.ethicapp.info/login"],
        ["two trailing slashes", "https://platform.ethicapp.info//"],
        ["a query", "https://platform.ethicapp.info?from=alpha"],
        ["an empty query", "https://platform.ethicapp.info/?"],
        ["a fragment", "https://platform.ethicapp.info#top"],
        ["user info", "https://user@platform.ethicapp.info"],
        ["an upper-case host", "https://Platform.EthicApp.info"],
        ["a host without a dot", "https://localhost"],
        ["a leading dot", "https://.ethicapp.info"],
        ["a trailing dot", "https://platform.ethicapp.info."],
        ["an empty label", "https://platform..info"],
        ["a label that starts with a hyphen", "https://-platform.ethicapp.info"],
        ["a label that ends with a hyphen", "https://platform-.ethicapp.info"],
        ["a space", "https://platform.ethicapp.info evil"],
        ["a leading space", " https://platform.ethicapp.info"],
        ["a tab", "https://platform.ethicapp.info\t"],
        ["a newline", "https://platform.ethicapp.info\nadd_header X 1;"],
        ["a semicolon", "https://platform.ethicapp.info;return 302 https://evil.example"],
        ["a double quote", "https://platform.ethicapp.info\"onclick=\"x"],
        ["a single quote", "https://platform.ethicapp.info'"],
        ["a dollar sign", "https://$host.ethicapp.info"],
        ["a template variable", "https://${NGINX_MOVED_TO_URL}.info"],
        ["a less-than sign", "https://platform.ethicapp.info<script>"],
        ["a greater-than sign", "https://platform.ethicapp.info>"],
        ["braces", "https://platform.ethicapp.info}"],
        ["a backslash", "https://platform.ethicapp.info\\"],
        ["a non-ASCII letter", "https://plataforma.ethicapp.clá"],
        ["only the scheme", "https://"],
        ["an empty value", ""],
    ]) {
        it(`rejects ${label}`, () => {
            assert.deepEqual(normalize(value), { status: 1, stdout: "", stderr: "" });
        });
    }
});

describe("the entrypoint", () => {
    const script = fs.readFileSync(ENTRYPOINT, "utf8");
    const dockerfile = fs.readFileSync(DOCKERFILE, "utf8");

    it("sources the validation from where the image installs it", () => {
        assert.match(script, /^\. \/usr\/local\/lib\/ethicapp-nginx\/moved-to-url\.sh$/mu);
        assert.match(dockerfile, /^COPY lib \/usr\/local\/lib\/ethicapp-nginx$/mu);
    });

    it("refuses an invalid value with an error that names the variable", () => {
        assert.match(script, /if ! MOVED_TO_URL="\$\(normalize_moved_to_url "\$NGINX_MOVED_TO_URL"\)"; then/u);
        assert.match(script, /echo "NGINX_MOVED_TO_URL is invalid:[^]*?>&2\n\s+exit 1/u);
    });

    it("renders the page with the validated address only", () => {
        assert.match(script, /envsubst '\$\{NGINX_MOVED_TO_URL\}' \\\n\s+< \/usr\/share\/nginx\/html\/static\/moved\/index\.html\.template \\\n\s+> \/usr\/share\/nginx\/html\/moved\/index\.html/u);
    });

    it("copies only root locations that the image installs", () => {
        assert.match(script, /^SNIPPETS=\/etc\/nginx\/ethicapp$/mu);
        assert.match(script, /^ROOT_LOCATION="\$SNIPPETS\/root-location\.conf"$/mu);
        assert.equal(ROOT_LOCATION_INCLUDE, "/etc/nginx/ethicapp/root-location.conf");
        const snippets = [...script.matchAll(/cp "\$SNIPPETS\/([\w-]+\.conf)"/gu)].map(match => match[1]);
        assert.deepEqual(snippets.sort(), ["root-moved-maintenance.conf", "root-moved.conf", "root-sign-in.conf"]);
        for (const snippet of snippets) {
            assert.ok(fs.existsSync(new URL(`conf.d/${snippet}`, NGINX_DIR)), `conf.d/${snippet} is missing`);
            assert.match(dockerfile, new RegExp(`^COPY .*conf\\.d/${snippet.replace(".", "\\.")} .*/etc/nginx/ethicapp/$`, "mu"));
        }
    });
});

describe("default.conf.template: the root path", () => {
    const signIn = serverLocations("default.conf.template");
    const moved = serverLocations("default.conf.template", MOVED_INCLUDES);

    it("opens the sign-in page without NGINX_MOVED_TO_URL", () => {
        const location = selectLocation(signIn, "/");
        assert.ok(location, "no location for /");
        assert.equal(location.modifier, "=");
        assert.deepEqual(directive(location, "return").map(child => child.args), [["302", "/auth/"]]);
    });

    it("serves the notice with NGINX_MOVED_TO_URL", () => {
        assertNoticeLocation(selectLocation(moved, "/"));
    });

    it("keeps the edge's server headers on the notice", () => {
        const [server] = findAll(readConfig("default.conf.template"), "server");
        assert.ok(server.children.some(child => child.name === "add_header_inherit" && child.args[0] === "merge"));
    });

    it("answers every other path as without it", () => {
        for (const uri of [
            "/login", "/auth", "/auth/", "/auth/login", "/student/", "/student/api/session", "/mng/",
            "/api/auth/password-policy", "/api/admin/ai-services/catalog", "/home", "/index.html",
            "/moved/index.html", "/static/moved/index.html.template", "//",
        ]) {
            const before = selectLocation(signIn, uri);
            const after = selectLocation(moved, uri);
            assert.deepEqual([after.modifier, after.pattern], [before.modifier, before.pattern], uri);
            assert.ok(!(after.modifier === "=" && after.pattern === "/"), uri);
        }
    });

    it("leaves dev.conf with its own sign-in redirect", () => {
        const location = selectLocation(serverLocations("dev.conf"), "/");
        assert.deepEqual(directive(location, "return").map(child => child.args), [["302", "/auth/"]]);
    });

    it("includes the root location by default as the entrypoint does", () => {
        assert.deepEqual(DEFAULT_INCLUDES, { [ROOT_LOCATION_INCLUDE]: "root-sign-in.conf" });
    });
});

describe("maintenance.conf.template: the root path", () => {
    const maintenance = serverLocations("maintenance.conf.template", MAINTENANCE_INCLUDES);
    const moved = serverLocations("maintenance.conf.template", MAINTENANCE_MOVED_INCLUDES);

    function answersMaintenance(locations, uri) {
        const location = selectLocation(locations, uri);
        assert.ok(location, `no location for ${uri}`);
        assert.deepEqual([location.modifier, location.pattern], ["", "/"], uri);
        assert.deepEqual(directive(location, "return").map(child => child.args), [["503"]], uri);
    }

    it("answers 503 at / without NGINX_MOVED_TO_URL", () => {
        answersMaintenance(maintenance, "/");
    });

    it("serves the notice at / with NGINX_MOVED_TO_URL", () => {
        assertNoticeLocation(selectLocation(moved, "/"));
    });

    it("answers 503 at every other path with NGINX_MOVED_TO_URL", () => {
        for (const uri of ["/auth/login", "/login", "/student/", "/mng/", "/api/auth/password-policy", "/home",
            "/moved/index.html", "//"]) {
            answersMaintenance(moved, uri);
        }
    });

    it("serves the notice's logo, font and favicon", () => {
        for (const [uri, kind, target] of [
            ["/images/logos/ethicapp-logo.svg", "alias", "/usr/share/nginx/html/static/logos/"],
            ["/static/fonts/nunito/nunito.css", "root", "/usr/share/nginx/html"],
            ["/favicon/favicon.ico", "alias", "/usr/share/nginx/html/static/favicon/"],
        ]) {
            const location = selectLocation(moved, uri);
            assert.deepEqual(directive(location, kind).map(child => child.args), [[target]], uri);
        }
    });

    it("declares the security headers of default.conf.template on the notice", () => {
        const [server] = findAll(readConfig("default.conf.template"), "server");
        const edge = headers(server.children);
        const notice = headers(selectLocation(moved, "/").directives);
        assert.deepEqual(notice["X-Request-Id"], ["$request_id", "always"]);
        for (const name of Object.keys(edge).filter(name => name !== "X-Request-Id")) {
            assert.deepEqual(notice[name], edge[name], name);
        }
        assert.deepEqual(Object.keys(notice).sort(), [...Object.keys(edge), "Cache-Control"].sort());
    });
});

describe("the notice page", () => {
    const template = fs.readFileSync(PAGE_TEMPLATE, "utf8");
    const address = "https://platform.ethicapp.info";
    const page = template.replaceAll("${NGINX_MOVED_TO_URL}", address);

    it("has no script, meta refresh or other automatic navigation", () => {
        assert.doesNotMatch(template, /<script/iu);
        assert.doesNotMatch(template, /http-equiv/iu);
        assert.doesNotMatch(template, /refresh/iu);
        assert.doesNotMatch(template, /\son[a-z]+\s*=/iu);
        assert.doesNotMatch(template, /<(form|iframe|object|embed|base)\b/iu);
    });

    it("uses no variable other than the validated address", () => {
        assert.deepEqual([...new Set(template.match(/\$\{?\w+\}?/gu))], ["${NGINX_MOVED_TO_URL}"]);
        assert.doesNotMatch(page, /\$/u);
    });

    it("links the full address in Spanish first, then in English", () => {
        const link = `<a href="${address}">${address}</a>`;
        const spanish = page.indexOf(`EthicApp se trasladó a\n          ${link}.\n          Actualiza tus marcadores.`);
        const english = page.indexOf(`EthicApp has moved to\n          ${link}.\n          Please update your bookmarks.`);
        assert.ok(spanish > 0, "the Spanish notice is missing");
        assert.ok(english > spanish, "the English notice must follow the Spanish one");
        assert.equal(page.split("<a ").length - 1, 2, "the page links only the new address");
        assert.match(page, /<html lang="es">/u);
        assert.match(page, /<section lang="en">/u);
    });

    it("loads its assets from the edge itself", () => {
        const assets = [...page.matchAll(/(?:src|href)="([^"]+)"/gu)].map(match => match[1])
            .filter(url => url !== address);
        assert.deepEqual(assets, [
            "/favicon/favicon.ico", "/static/fonts/nunito/nunito.css", "/images/logos/ethicapp-logo.svg",
        ]);
    });
});
