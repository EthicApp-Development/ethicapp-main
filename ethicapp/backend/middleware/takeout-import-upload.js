import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";
import multer from "multer";

import { uploadsPath } from "../config/uploads.config.js";
import {
    PARTIAL_SUFFIX,
    takeoutImportUserDirectory,
} from "../services/takeout-import/import-paths.js";
import { maxPackageBytes } from "../services/takeout-import/import-package-size.js";

/**
 * The upload of a takeout package for an import (#1461, epic #1460): one zip
 * file in the multipart field `package`, written straight to the protected
 * uploads volume as `takeout-imports/<user_id>/<import_id>.zip.partial`, with
 * a size limit of its own (ETHICAPP_TAKEOUT_IMPORT_MAX_BYTES, 100 MiB by
 * default; services/takeout-import/import-package-size.js) instead of the
 * 5 MB of middleware/upload.js. The import id is a new UUID, set on the file
 * as `req.file.importId` (and its owner as `req.file.importUserId`);
 * services/takeout-import/import-uploads.js then renames the file into place
 * and records the import.
 *
 * The route runs it after checking the session (a teacher, not an
 * impersonation). Refusals answer `{ error, code }`, and multer removes any
 * file it wrote:
 * - 401 NOT_AUTHENTICATED without a session user id;
 * - 400 INVALID_FILE_TYPE for a file that is not named `.zip` or whose type
 *   is not a zip's;
 * - 413 PACKAGE_TOO_LARGE, with `maxBytes`, for a file over the limit;
 * - 400 UNEXPECTED_FILE_FIELD for another file field or a second file;
 * - 400 PACKAGE_REQUIRED when the request carries no file;
 * - 400 INVALID_UPLOAD for a malformed multipart body or too many fields.
 * The contents are not checked here: the package reader validates them.
 */

export const TAKEOUT_IMPORT_FIELD = "package";

// The types browsers and tools send for a .zip file.
const ZIP_MIME_TYPES = new Set([
    "application/zip",
    "application/x-zip",
    "application/x-zip-compressed",
    "application/zip-compressed",
    "multipart/x-zip",
    "application/octet-stream",
]);

const USER_ID_PATTERN = /^[1-9][0-9]{0,9}$/;
const MAX_FIELDS = 10;
const MAX_FIELD_BYTES = 1024;

function refusal(status, code, error, extra = {}) {
    return Object.assign(new Error(error), { status, code, extra });
}

/**
 * Whether a file part looks like a zip by its name and declared type.
 * @param {{ originalname?: string, mimetype?: string }} file
 * @returns {boolean}
 */
export function isZipFilePart(file) {
    const name = typeof file?.originalname === "string" ? file.originalname : "";
    const type = typeof file?.mimetype === "string" ? file.mimetype.toLowerCase() : "";
    return /\.zip$/i.test(name) && ZIP_MIME_TYPES.has(type);
}

/**
 * The response of an upload error: status and body.
 * @param {Error} error
 * @param {number} maxBytes
 * @returns {{ status: number, body: { error: string, code: string } }}
 */
export function uploadErrorResponse(error, maxBytes) {
    if (error?.code === "LIMIT_FILE_SIZE") {
        return {
            status: 413,
            body:   {
                error: "The package is larger than allowed.",
                code:  "PACKAGE_TOO_LARGE",
                maxBytes,
            },
        };
    }
    if (error?.code === "LIMIT_UNEXPECTED_FILE" || error?.code === "LIMIT_FILE_COUNT") {
        return {
            status: 400,
            body:   { error: "Only one package file is accepted.", code: "UNEXPECTED_FILE_FIELD" },
        };
    }
    if (typeof error?.status === "number" && typeof error?.code === "string") {
        return {
            status: error.status,
            body:   { error: error.message, code: error.code, ...error.extra },
        };
    }
    // A file system error is the server's; anything else multer or busboy
    // reports (a malformed body, too many fields) is the request's.
    if (error?.syscall || typeof error?.errno === "number" || error instanceof TypeError) {
        return { status: 500, body: { error: "Internal server error", code: "INTERNAL_ERROR" } };
    }
    return { status: 400, body: { error: "The upload is not valid.", code: "INVALID_UPLOAD" } };
}

/**
 * @param {Object} [options]
 * @param {string} [options.uploadsRoot] - The uploads root; by default the
 *     one the protected uploads controller serves.
 * @param {number} [options.maxBytes] - The size limit; by default the
 *     configured one.
 * @param {() => string} [options.generateId] - A new import id (a UUID in
 *     lower case).
 * @param {Object} [options.logger]
 * @returns {import("express").RequestHandler}
 */
export function createTakeoutImportUpload({
    uploadsRoot = path.resolve(process.cwd(), uploadsPath),
    maxBytes = maxPackageBytes(),
    generateId = randomUUID,
    logger = console,
} = {}) {
    const root = path.resolve(uploadsRoot);

    const storage = multer.diskStorage({
        destination(req, file, callback) {
            let directory;
            try {
                directory = takeoutImportUserDirectory(root, req.takeoutImportUserId);
            } catch (error) {
                callback(error);
                return;
            }
            fs.mkdir(directory, { recursive: true }, error => callback(error, directory));
        },
        filename(req, file, callback) {
            file.importId = generateId();
            file.importUserId = Number(req.takeoutImportUserId);
            callback(null, `${file.importId}.zip${PARTIAL_SUFFIX}`);
        },
    });

    const upload = multer({
        storage,
        fileFilter(req, file, callback) {
            if (!isZipFilePart(file)) {
                callback(refusal(400, "INVALID_FILE_TYPE", "The package must be a .zip file."));
                return;
            }
            callback(null, true);
        },
        limits: {
            fileSize:  maxBytes,
            files:     1,
            fields:    MAX_FIELDS,
            fieldSize: MAX_FIELD_BYTES,
        },
    }).single(TAKEOUT_IMPORT_FIELD);

    return function takeoutImportUpload(req, res, next) {
        const userId = String(req.session?.uid ?? "");
        if (!USER_ID_PATTERN.test(userId)) {
            res.status(401).json({ error: "Unauthorized", code: "NOT_AUTHENTICATED" });
            return;
        }
        req.takeoutImportUserId = Number(userId);

        upload(req, res, (error) => {
            if (error) {
                const { status, body } = uploadErrorResponse(error, maxBytes);
                if (status === 500) {
                    logger.error(
                        "[takeout-import] The package upload failed.",
                        error?.code || error?.message
                    );
                }
                res.status(status).json(body);
                return;
            }
            if (!req.file) {
                res.status(400).json({
                    error: "A package file is required.",
                    code:  "PACKAGE_REQUIRED",
                });
                return;
            }
            next();
        });
    };
}
