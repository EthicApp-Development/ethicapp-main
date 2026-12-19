import path from "path";

/**
 * Where takeout packages live under the protected uploads root (#1299):
 * `takeouts/<user_id>/<request_id>.zip`, the only form the
 * takeout_requests_file_path_check constraint (V52) accepts, and one that the
 * path rule of upload_deletion_requests (V32) accepts too.
 */

export const TAKEOUTS_DIRECTORY = "takeouts";

const USER_ID_PATTERN = /^[1-9][0-9]{0,9}$/;
const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RELATIVE_PATH_PATTERN = new RegExp(
    `^${TAKEOUTS_DIRECTORY}/([1-9][0-9]{0,9})/([0-9a-f-]{36})\\.zip$`
);

/**
 * The relative path of a request's package.
 * @param {number|string} userId
 * @param {string} requestId - The request's UUID, in lower case.
 * @returns {string}
 */
export function takeoutPackagePath(userId, requestId) {
    const user = String(userId);
    const request = String(requestId);
    if (!USER_ID_PATTERN.test(user) || !REQUEST_ID_PATTERN.test(request)) {
        throw new TypeError("Invalid takeout package owner or request id.");
    }
    return `${TAKEOUTS_DIRECTORY}/${user}/${request}.zip`;
}

/**
 * The absolute path of a stored package path, or null when it is not a
 * takeout package path. Checks the text only.
 * @param {string} uploadsRoot - Absolute uploads root.
 * @param {string} relativePath
 * @returns {string|null}
 */
export function resolveTakeoutPackagePath(uploadsRoot, relativePath) {
    if (typeof relativePath !== "string") {
        return null;
    }
    const match = RELATIVE_PATH_PATTERN.exec(relativePath);
    if (!match || !REQUEST_ID_PATTERN.test(match[2])) {
        return null;
    }
    return path.join(path.resolve(uploadsRoot), TAKEOUTS_DIRECTORY, match[1], `${match[2]}.zip`);
}
