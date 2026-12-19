import fs from "fs";
import path from "path";

/**
 * The files a takeout package copies from the protected uploads root
 * (#1300): a case's PDF, its rendered pages and its representation manifest.
 *
 * A stored path is a public upload path (`/uploads/cases/12/case.pdf`,
 * `/uploads/seed-assets/x.pdf`, also with `assets/uploads/` or without the
 * leading slash, as controllers/protected-uploads.js accepts them). A file is
 * listed only when its normalized path, and its real path once symbolic links
 * are followed, are inside the uploads root, and it is a readable regular
 * file. Anything else resolves to null, and the builder records the gap.
 */

const PUBLIC_PREFIXES = ["assets/uploads/", "uploads/"];

function isInside(candidatePath, parentDirectory) {
    const relativePath = path.relative(parentDirectory, candidatePath);
    return Boolean(relativePath)
        && !relativePath.startsWith("..")
        && !path.isAbsolute(relativePath);
}

/**
 * The path of a public upload path relative to the uploads root, normalized,
 * or null when it is not an upload path or leaves the root.
 * @param {unknown} publicPath
 * @returns {string|null}
 */
export function relativeUploadPath(publicPath) {
    if (typeof publicPath !== "string" || publicPath.includes("\0")) {
        return null;
    }
    const withoutLeadingSlashes = publicPath.replaceAll("\\", "/").replace(/^\/+/, "");
    const prefix = PUBLIC_PREFIXES.find(candidate => withoutLeadingSlashes.startsWith(candidate));
    if (!prefix) {
        return null;
    }
    const normalized = path.posix.normalize(withoutLeadingSlashes.slice(prefix.length));
    if (
        !normalized ||
        normalized === "." ||
        normalized.startsWith("/") ||
        normalized === ".." ||
        normalized.startsWith("../")
    ) {
        return null;
    }
    return normalized;
}

/**
 * The absolute path, under `uploadsRoot`, of a readable regular file named
 * by a public upload path, or null.
 * @param {string} uploadsRoot - Absolute uploads root.
 * @param {unknown} publicPath
 * @param {Object} [fileSystem] - fs.promises, or a fake.
 * @returns {Promise<string|null>}
 */
export async function resolveUploadFile(uploadsRoot, publicPath, fileSystem = fs.promises) {
    const relativePath = relativeUploadPath(publicPath);
    if (!relativePath) {
        return null;
    }
    const root = path.resolve(uploadsRoot);
    const absolutePath = path.resolve(root, relativePath);
    if (!isInside(absolutePath, root)) {
        return null;
    }

    try {
        const [realRoot, realPath] = await Promise.all([
            fileSystem.realpath(root),
            fileSystem.realpath(absolutePath),
        ]);
        if (!isInside(realPath, realRoot)) {
            return null;
        }
        const stats = await fileSystem.stat(realPath);
        if (!stats.isFile()) {
            return null;
        }
        await fileSystem.access(realPath, fs.constants.R_OK);
    } catch {
        return null;
    }
    return absolutePath;
}
