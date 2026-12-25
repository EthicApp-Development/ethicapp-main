import fs from "fs";
import path from "path";

import { uploadsPath } from "../../config/uploads.config.js";
import {
    isImportId,
    PARTIAL_SUFFIX,
    resolveTakeoutImportPackagePath,
    takeoutImportPackagePath,
} from "./import-paths.js";
import { takeoutImportsStore } from "./import-store.js";

/**
 * Turns a package that the upload middleware
 * (middleware/takeout-import-upload.js) wrote as
 * `takeout-imports/<user_id>/<import_id>.zip.partial` into a recorded import
 * (#1461):
 *
 * 1. the partial file is renamed to its final path,
 *    `takeout-imports/<user_id>/<import_id>.zip`, so the processor never sees
 *    a package that is still being written;
 * 2. the import is recorded as `uploaded` with that path and the file's size;
 * 3. when the teacher already has an import in progress, nothing is
 *    recorded, the file is deleted, and that import is returned with
 *    `created: false`. The route answers it with IMPORT_IN_PROGRESS.
 *
 * Any failure deletes the file. A process that stops between the rename and
 * the record leaves a file that no import owns; the processor's orphan sweep
 * deletes it.
 */

export const IMPORT_IN_PROGRESS = "IMPORT_IN_PROGRESS";

/**
 * @param {Object} [options]
 * @param {Object} [options.store] - A TakeoutImportsStore.
 * @param {string} [options.uploadsRoot]
 * @param {Object} [options.fileSystem] - fs.promises, or a fake.
 */
export function createTakeoutImportUploads({
    store = takeoutImportsStore,
    uploadsRoot = path.resolve(process.cwd(), uploadsPath),
    fileSystem = fs.promises,
    logger = console,
} = {}) {
    const root = path.resolve(uploadsRoot);

    async function removeQuietly(absolutePath) {
        try {
            await fileSystem.rm(absolutePath, { force: true });
        } catch (error) {
            logger.warn("[takeout-import] Could not remove an uploaded package.", error?.code);
        }
    }

    // The final and partial paths of the upload, checked against the file
    // the middleware wrote; null when they do not match.
    function pathsOf(userId, file) {
        if (!isImportId(file?.importId) || Number(file?.importUserId) !== Number(userId)) {
            return null;
        }
        let relativePath;
        try {
            relativePath = takeoutImportPackagePath(userId, file.importId);
        } catch {
            return null;
        }
        const finalPath = resolveTakeoutImportPackagePath(root, relativePath);
        const partialPath = `${finalPath}${PARTIAL_SUFFIX}`;
        if (typeof file.path !== "string" || path.resolve(file.path) !== partialPath) {
            return null;
        }
        return { relativePath, finalPath, partialPath };
    }

    /**
     * Records the uploaded package of `userId` as a new import.
     * @param {{ userId: number, file: object }} upload - `file` is the
     *     request's `req.file` after the upload middleware.
     * @returns {Promise<{ import: object, created: boolean }>} The new import,
     *     or, with `created: false`, the one already in progress.
     */
    async function recordUploadedPackage({ userId, file }) {
        const paths = pathsOf(userId, file);
        if (!paths) {
            if (typeof file?.path === "string") {
                await removeQuietly(file.path);
            }
            throw new TypeError("The uploaded file is not a takeout import upload of this user.");
        }

        try {
            await fileSystem.rename(paths.partialPath, paths.finalPath);
            const { size } = await fileSystem.stat(paths.finalPath);
            const result = await store.createUploaded({
                id:        file.importId,
                userId:    Number(userId),
                filePath:  paths.relativePath,
                sizeBytes: size,
            });
            if (!result.created) {
                await removeQuietly(paths.finalPath);
            }
            return result;
        } catch (error) {
            await removeQuietly(paths.partialPath);
            await removeQuietly(paths.finalPath);
            throw error;
        }
    }

    /**
     * Deletes an upload that will not be recorded (the route refused it
     * after the middleware stored it).
     * @param {object} file - `req.file`.
     */
    async function discardUpload(file) {
        if (typeof file?.path === "string") {
            await removeQuietly(file.path);
        }
    }

    return { recordUploadedPackage, discardUpload };
}

export const takeoutImportUploads = createTakeoutImportUploads();
