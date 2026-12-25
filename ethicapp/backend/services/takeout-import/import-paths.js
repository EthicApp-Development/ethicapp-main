import path from "path";

/**
 * Where uploaded takeout packages live under the protected uploads root
 * (#1461): `takeout-imports/<user_id>/<import_id>.zip`, the only form the
 * takeout_imports_file_path_check constraint (V62) accepts, and one that the
 * path rule of upload_deletion_requests (V32) accepts too. While the upload
 * is being written, the file is `<import_id>.zip.partial` in the same folder.
 */

export const TAKEOUT_IMPORTS_DIRECTORY = "takeout-imports";

export const PARTIAL_SUFFIX = ".partial";

const USER_ID_PATTERN = /^[1-9][0-9]{0,9}$/;
const IMPORT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RELATIVE_PATH_PATTERN = new RegExp(
    `^${TAKEOUT_IMPORTS_DIRECTORY}/([1-9][0-9]{0,9})/([0-9a-f-]{36})\\.zip$`
);

/**
 * Whether `value` is an import id: a UUID in lower case.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isImportId(value) {
    return typeof value === "string" && IMPORT_ID_PATTERN.test(value);
}

/**
 * The relative path of an import's package.
 * @param {number|string} userId
 * @param {string} importId - The import's UUID, in lower case.
 * @returns {string}
 */
export function takeoutImportPackagePath(userId, importId) {
    const user = String(userId);
    if (!USER_ID_PATTERN.test(user) || !isImportId(importId)) {
        throw new TypeError("Invalid takeout import owner or id.");
    }
    return `${TAKEOUT_IMPORTS_DIRECTORY}/${user}/${importId}.zip`;
}

/**
 * The absolute path of a stored package path, or null when it is not a
 * takeout import package path. Checks the text only.
 * @param {string} uploadsRoot - Absolute uploads root.
 * @param {string} relativePath
 * @returns {string|null}
 */
export function resolveTakeoutImportPackagePath(uploadsRoot, relativePath) {
    if (typeof relativePath !== "string") {
        return null;
    }
    const match = RELATIVE_PATH_PATTERN.exec(relativePath);
    if (!match || !isImportId(match[2])) {
        return null;
    }
    return path.join(
        path.resolve(uploadsRoot),
        TAKEOUT_IMPORTS_DIRECTORY,
        match[1],
        `${match[2]}.zip`
    );
}

/**
 * The folder of a user's uploaded packages.
 * @param {string} uploadsRoot - Absolute uploads root.
 * @param {number|string} userId
 * @returns {string}
 */
export function takeoutImportUserDirectory(uploadsRoot, userId) {
    const user = String(userId);
    if (!USER_ID_PATTERN.test(user)) {
        throw new TypeError("Invalid takeout import owner.");
    }
    return path.join(path.resolve(uploadsRoot), TAKEOUT_IMPORTS_DIRECTORY, user);
}
