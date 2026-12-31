// Serves the React teacher app (ethicapp/teacher-app, #1507, epic #1501)
// under /teacher/, from its Vite build. It is mounted behind requireLegacyAuth,
// as /home is, and answers only role "P", redirecting other roles where /home
// sends them. Every client route below /teacher/ gets index.html, so that the
// app's router can take it; a missing asset gets 404 instead.
//
// In development NGINX sends /teacher/ to the Vite dev server instead
// (nginx/conf.d/dev.conf), so this router serves only a local build there.
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const TEACHER_APP_BASE_PATH = "/teacher";

// <repo>/ethicapp/backend/controllers -> <repo>/ethicapp/teacher-app/dist, the
// same path as in the image (/app/teacher-app/dist).
export const DEFAULT_TEACHER_APP_DIST = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../teacher-app/dist"
);

// The teacher translation catalogs, {es_CL,en_US}.json (#1621): files of the
// teacher app, which bundles them, at <repo>/ethicapp/teacher-app/src/i18n/locales,
// the same path as in the image (/app/teacher-app/src/i18n/locales). The
// backend serves them under /assets/locales/ for the AngularJS shell at /home
// (app.js), until epic #1506 removes it.
export const TEACHER_APP_LOCALES_DIR = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../../teacher-app/src/i18n/locales"
);

// Vite writes the bundles under assets/ with a content hash in each name, so
// a file there never changes. index.html names the current bundles and holds
// the teacher's page, so it is never stored. Other build files (Vite's public
// directory) keep their names and are revalidated.
export const HASHED_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const INDEX_CACHE_CONTROL = "no-store";
export const UNHASHED_FILE_CACHE_CONTROL = "no-cache";

const TEACHER_ROLE = "P";

export function cacheControlFor(relativePath) {
    const normalized = relativePath.split(path.sep).join("/");
    if (normalized === "index.html") {
        return INDEX_CACHE_CONTROL;
    }
    if (normalized.startsWith("assets/")) {
        return HASHED_ASSET_CACHE_CONTROL;
    }
    return UNHASHED_FILE_CACHE_CONTROL;
}

// A request for a file (under assets/, or whose last segment has a dot, as
// an extension or a dotfile has) that the build does not hold is a missing
// file, not a client route. Client routes have no dots.
export function isFileRequest(requestPath) {
    return requestPath.startsWith("/assets/") || path.posix.basename(requestPath).includes(".");
}

function requireTeacherRole(req, res, next) {
    if (req.session?.role !== TEACHER_ROLE) {
        // /home redirects to "." relative to itself, which is the site root.
        return res.redirect("/");
    }
    return next();
}

// "/teacher" without its trailing slash: the app's relative URLs and its
// router's basename need the slash.
function addTrailingSlash(req, res, next) {
    const [pathname, query] = req.originalUrl.split(/\?(.*)/s);
    if (pathname.toLowerCase() === TEACHER_APP_BASE_PATH) {
        const search = query === undefined ? "" : `?${query}`;
        return res.redirect(`${TEACHER_APP_BASE_PATH}/${search}`);
    }
    return next();
}

/**
 * @param {{ distDir?: string }} [options] distDir: the teacher app's build
 *   directory; defaults to ethicapp/teacher-app/dist
 * @returns {import("express").Router}
 */
export function createTeacherAppRouter({ distDir = DEFAULT_TEACHER_APP_DIST } = {}) {
    const router = express.Router();
    const indexFile = path.join(distDir, "index.html");

    const serveBuild = express.static(distDir, {
        dotfiles:    "ignore",
        index:       false,
        redirect:    false,
        fallthrough: true,
        setHeaders(res, filePath) {
            res.setHeader("Cache-Control", cacheControlFor(path.relative(distDir, filePath)));
        },
    });

    function serveIndex(req, res, next) {
        if (req.method !== "GET" && req.method !== "HEAD") {
            return next();
        }
        if (isFileRequest(req.path)) {
            return next();
        }
        res.setHeader("Cache-Control", INDEX_CACHE_CONTROL);
        return res.sendFile(indexFile, (error) => {
            if (!error) {
                return undefined;
            }
            // No build (a development checkout before `npm run build`): the
            // same 404 as any unknown path.
            if (error.code === "ENOENT" || error.status === 404) {
                res.removeHeader("Cache-Control");
                return next();
            }
            return next(error);
        });
    }

    router.use(TEACHER_APP_BASE_PATH, requireTeacherRole, addTrailingSlash, serveBuild, serveIndex);

    return router;
}

export default createTeacherAppRouter();
