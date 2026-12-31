import express from "express";
import path from "path";

const FONT_EXTENSIONS = [".woff", ".woff2", ".ttf", ".eot", ".otf", ".svg"];
const IMAGE_EXTENSIONS = [".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico"];

// The only parts of frontend/assets the teacher UI loads, and the file types
// each may serve. Everything else (package files, raw sources, uploads left
// in the tree, dotfiles) stays private. Source maps are added outside
// production only (#187). A directory may be served from another folder
// (mountStaticAssets' directoryRoots): the catalogs come from the teacher app
// (#1621).
export const PUBLIC_ASSET_DIRECTORIES = [
    // assets-bundle.css @imports the sibling stylesheets at runtime.
    { directory: "css", extensions: [".css"], sourceMaps: true },
    { directory: "js/dist", extensions: [".js"], sourceMaps: true },
    { directory: "images", extensions: IMAGE_EXTENSIONS },
    { directory: "static/views", extensions: [".html"] },
    // The teacher catalogs, which the AngularJS shell reads with angular-translate.
    { directory: "locales", extensions: [".json"] },
    { directory: "fontawesome", extensions: [".css", ...FONT_EXTENSIONS] },
    { directory: "webfonts", extensions: FONT_EXTENSIONS },
];

const STATIC_OPTIONS = {
    dotfiles:    "ignore",
    index:       false,
    redirect:    false,
    fallthrough: true,
};

function serveExtensions(root, extensions) {
    const allowed = new Set(extensions);
    const serve = express.static(root, STATIC_OPTIONS);

    return (req, res, next) => {
        if (!allowed.has(path.extname(req.path).toLowerCase())) {
            return next();
        }
        return serve(req, res, next);
    };
}

/**
 * Mounts the public asset directories under /assets, plus /static/views for
 * the teacher route templates, which teacher-routes.js loads with paths
 * relative to /home.
 * @param {import("express").Express} app
 * @param {string} assetsRoot absolute path of frontend/assets
 * @param {{ sourceMaps?: boolean, directoryRoots?: Record<string, string> }} [options]
 *   sourceMaps: serve .map files; defaults to true outside production.
 *   directoryRoots: an absolute folder to serve a directory from, by its
 *   name in PUBLIC_ASSET_DIRECTORIES, in place of assetsRoot/<directory>.
 */
export function mountStaticAssets(app, assetsRoot,
    { sourceMaps = process.env.NODE_ENV !== "production", directoryRoots = {} } = {}) {
    for (const { directory, extensions, sourceMaps: hasMaps } of PUBLIC_ASSET_DIRECTORIES) {
        const allowed = sourceMaps && hasMaps ? [...extensions, ".map"] : extensions;
        const root = directoryRoots[directory] ?? path.join(assetsRoot, directory);
        app.use(`/assets/${directory}`, serveExtensions(root, allowed));
    }

    app.use("/static/views", serveExtensions(path.join(assetsRoot, "static/views"), [".html"]));
}
