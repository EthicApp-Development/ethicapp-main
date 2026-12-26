import express from "express";
import path from "path";

import { uploadsPath } from "../config/uploads.config.js";
import { createTakeoutImportUpload } from "../middleware/takeout-import-upload.js";
import { IMPORT_ROUTE_ERROR_CODES } from "../services/takeout-import/import-codes.js";
import { maxPackageBytes } from "../services/takeout-import/import-package-size.js";
import {
    TAKEOUT_IMPORT_STATUS,
    takeoutImportsStore,
} from "../services/takeout-import/import-store.js";
import { createTakeoutImportUploads } from "../services/takeout-import/import-uploads.js";

/**
 * A teacher's import of a takeout package (#1465, epic #1460): upload a
 * package, then follow its progress, its error or its summary. The package
 * is processed in the background (services/takeout-import/).
 *
 * Both routes act on the session's own account only: no id or user comes
 * from the client, and they refuse every role but a teacher. The upload
 * also refuses an administrator impersonating a teacher (epic #1460, out of
 * scope); the status read does not, as GET /takeout does not. The
 * upload goes through the same-origin check of every teacher POST
 * (middleware/requireSameOriginWrites.js). Refusals answer `{ error, code }`
 * with a code of IMPORT_ROUTE_ERROR_CODES
 * (services/takeout-import/import-codes.js), for the page to translate.
 */

const {
    NOT_AUTHENTICATED,
    FORBIDDEN,
    IMPERSONATION_NOT_ALLOWED,
    IMPORT_IN_PROGRESS,
    INTERNAL_ERROR,
} = IMPORT_ROUTE_ERROR_CODES;

const REFUSALS = Object.freeze({
    [NOT_AUTHENTICATED]: { status: 401, error: "Unauthorized" },
    [FORBIDDEN]:         {
        status: 403,
        error:  "Only a teacher can import a takeout package.",
    },
    [IMPERSONATION_NOT_ALLOWED]: {
        status: 403,
        error:  "A takeout package cannot be imported while impersonating a teacher.",
    },
    [IMPORT_IN_PROGRESS]: { status: 409, error: "An import is already in progress." },
    [INTERNAL_ERROR]:     { status: 500, error: "Internal server error" },
});

function refuse(res, code, extra = {}) {
    const { status, error } = REFUSALS[code];
    return res.status(status).json({ error, code, ...extra });
}

function isoOrNull(value) {
    if (value === null || value === undefined) {
        return null;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * What the teacher sees of an import: its progress, its error once failed
 * and its summary once completed. The package path, owner and lease stay
 * on the server.
 * @param {object|null} item - An import of TakeoutImportsStore.
 */
export function takeoutImportView(item) {
    if (!item) {
        return null;
    }
    const failed = item.status === TAKEOUT_IMPORT_STATUS.FAILED;
    const completed = item.status === TAKEOUT_IMPORT_STATUS.COMPLETED;
    return {
        id:             item.id,
        status:         item.status,
        stage:          item.stage ?? null,
        processedItems: Number(item.processedItems ?? 0),
        totalItems:     item.totalItems ?? null,
        errorCode:      failed ? item.errorCode ?? null : null,
        errorEntryPath: failed ? item.errorEntryPath ?? null : null,
        sizeBytes:      item.sizeBytes ?? null,
        uploadedAt:     isoOrNull(item.uploadedAt),
        finishedAt:     isoOrNull(item.finishedAt),
        summary:        completed ? item.summary ?? null : null,
    };
}

/**
 * @param {Object} [dependencies]
 * @param {Object} [dependencies.store] - A TakeoutImportsStore.
 * @param {string} [dependencies.uploadsRoot] - The protected uploads root
 *     the packages are written under.
 * @param {number} [dependencies.maxBytes] - The package size limit.
 * @param {() => string} [dependencies.generateId] - A new import id.
 * @param {{ error: Function, warn: Function }} [dependencies.logger]
 */
export function createTakeoutImportsRouter({
    store = takeoutImportsStore,
    uploadsRoot = path.resolve(process.cwd(), uploadsPath),
    maxBytes = maxPackageBytes(),
    generateId,
    logger = console,
} = {}) {
    const router = express.Router();
    const upload = createTakeoutImportUpload({ uploadsRoot, maxBytes, generateId, logger });
    const uploads = createTakeoutImportUploads({ store, uploadsRoot, logger });

    // A teacher's session.
    function requireTeacher(req, res, next) {
        if (!req.session?.uid) {
            return refuse(res, NOT_AUTHENTICATED);
        }
        if (req.session.role !== "P") {
            return refuse(res, FORBIDDEN);
        }
        return next();
    }

    // The teacher's own session, not an impersonation. Runs before the
    // upload middleware, so nothing of a refused upload is written.
    function refuseImpersonation(req, res, next) {
        if (req.session.impersonating) {
            return refuse(res, IMPERSONATION_NOT_ALLOWED);
        }
        return next();
    }

    /**
     * @route POST /takeout/imports
     * @description Uploads a takeout package (multipart, one `.zip` file in
     *   the field `package`) and records an import, processed in the
     *   background. Session, role and impersonation are checked before the
     *   upload is read, so a refused request stores nothing.
     * @returns 202 `{ import }`; 400 PACKAGE_REQUIRED, INVALID_FILE_TYPE,
     *   UNEXPECTED_FILE_FIELD or INVALID_UPLOAD; 401 NOT_AUTHENTICATED; 403
     *   FORBIDDEN for any role but a teacher, IMPERSONATION_NOT_ALLOWED for an
     *   administrator impersonating one; 409 IMPORT_IN_PROGRESS with the
     *   import in progress as `import` (the upload is deleted); 413
     *   PACKAGE_TOO_LARGE with `maxBytes`; 500 INTERNAL_ERROR.
     */
    async function recordImport(req, res) {
        try {
            const result = await uploads.recordUploadedPackage({
                userId: Number(req.session.uid),
                file:   req.file,
            });
            const view = takeoutImportView(result.import);
            if (!result.created) {
                return refuse(res, IMPORT_IN_PROGRESS, { import: view });
            }
            return res.status(202).json({ import: view });
        } catch (error) {
            await uploads.discardUpload(req.file);
            logger.error("[takeout-import] Could not record the import:",
                error?.code || error?.message);
            return refuse(res, INTERNAL_ERROR);
        }
    }

    /**
     * @route GET /takeout/imports/latest
     * @description The teacher's latest import, whatever its status, and the
     *   package size limit, so the page can check a file before uploading it.
     * @returns 200 `{ import, maxBytes }`, `import` null when the teacher
     *   never imported a package (or the import is past its retention); 401
     *   NOT_AUTHENTICATED; 403 FORBIDDEN for any role but a teacher; 500
     *   INTERNAL_ERROR. An administrator impersonating the teacher may read
     *   it, as GET /takeout. `Cache-Control: no-store`, since the page polls it.
     */
    async function readLatest(req, res) {
        try {
            const latest = await store.findLatestForUser(Number(req.session.uid));
            res.set("Cache-Control", "private, no-store");
            return res.status(200).json({ import: takeoutImportView(latest), maxBytes });
        } catch (error) {
            logger.error("[takeout-import] Could not read the latest import:",
                error?.code || error?.message);
            return refuse(res, INTERNAL_ERROR);
        }
    }

    router.post("/takeout/imports", requireTeacher, refuseImpersonation, upload, recordImport);
    router.get("/takeout/imports/latest", requireTeacher, readLatest);

    return router;
}

export default createTakeoutImportsRouter();
