import express from "express";
import fs from "fs";
import path from "path";
import { pipeline } from "stream/promises";

import { uploadsPath } from "../config/uploads.config.js";
import { requireRole } from "../helpers/auth-helper.js";
import { resolveTakeoutPackagePath } from "../services/takeout/takeout-paths.js";
import {
    TAKEOUT_STATUS,
    takeoutRequestsStore,
} from "../services/takeout/takeout-requests.store.js";
import { requestSourceBaseUrl } from "../services/takeout/takeout-source.js";

/**
 * A teacher's takeout package of their cases, designs and activities (epic
 * #1296): ask for one and read its status (#1299), and download it (#1302).
 * The package is built in the background
 * (services/takeout/takeout-processor.js).
 *
 * The request and status routes act on the session's own account only: no id
 * comes from the client. The download takes the package's id, and serves it
 * only to its owner (see GET /takeout/:id/download). Writes go through the
 * same-origin check of every teacher POST
 * (middleware/requireSameOriginWrites.js). Errors carry a stable `code` for
 * the page to translate.
 */

const IMPERSONATION_NOT_ALLOWED = Object.freeze({
    error: "A takeout package cannot be requested while impersonating a teacher.",
    code:  "IMPERSONATION_NOT_ALLOWED",
});
const DOWNLOAD_NOT_ALLOWED = Object.freeze({
    error: "A takeout package cannot be downloaded while impersonating a teacher.",
    code:  "IMPERSONATION_NOT_ALLOWED",
});
const INTERNAL_ERROR = Object.freeze({
    error: "Internal server error",
    code:  "INTERNAL_ERROR",
});
const NOT_FOUND = Object.freeze({
    error: "Not found",
    code:  "NOT_FOUND",
});

const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Opens the package file itself, never a symbolic link in its place.
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);

/**
 * The name a downloaded package is saved as: the day it was ready, in UTC.
 * @param {object} request - A ready request.
 * @returns {string}
 */
export function takeoutDownloadFileName(request) {
    const readyAt = new Date(request?.readyAt ?? NaN);
    const day = Number.isNaN(readyAt.getTime()) ? null : readyAt.toISOString().slice(0, 10);
    return day ? `ethicapp-takeout-${day}.zip` : "ethicapp-takeout.zip";
}

function isoOrNull(value) {
    if (value === null || value === undefined) {
        return null;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * What the teacher sees of a request. A ready package past its download
 * period reads as expired before the processor marks it so.
 * @param {object|null} request - A request of TakeoutRequestsStore.
 * @param {number} [nowMs]
 */
export function takeoutRequestView(request, nowMs = Date.now()) {
    if (!request) {
        return null;
    }
    const expiresAt = isoOrNull(request.expiresAt);
    const pastExpiry = expiresAt !== null && Date.parse(expiresAt) <= nowMs;
    const status = request.status === TAKEOUT_STATUS.READY && pastExpiry
        ? TAKEOUT_STATUS.EXPIRED
        : request.status;

    return {
        id:           request.id,
        status,
        requestedAt:  isoOrNull(request.requestedAt),
        readyAt:      isoOrNull(request.readyAt),
        expiresAt,
        sizeBytes:    request.sizeBytes ?? null,
        errorCode:    status === TAKEOUT_STATUS.FAILED ? request.errorCode ?? null : null,
        downloadedAt: isoOrNull(request.downloadedAt),
    };
}

/**
 * @param {Object} [dependencies]
 * @param {Object} [dependencies.store] - A TakeoutRequestsStore.
 * @param {() => number} [dependencies.now]
 * @param {{ error: Function, warn: Function }} [dependencies.logger]
 * @param {string} [dependencies.uploadsRoot] - The uploads root the packages
 *     are under; by default the one the takeout processor writes to.
 * @param {Object} [dependencies.fileSystem] - fs.promises, or a fake.
 */
export function createTakeoutRouter({
    store = takeoutRequestsStore,
    now = Date.now,
    logger = console,
    uploadsRoot = path.resolve(process.cwd(), uploadsPath),
    fileSystem = fs.promises,
} = {}) {
    const router = express.Router();
    const root = path.resolve(uploadsRoot);

    /**
     * @route GET /takeout
     * @description The teacher's latest takeout request, whatever its status.
     * @returns 200 `{ request }`, null when the teacher never asked for one;
     *   401 without a session, 403 for any role other than a teacher.
     */
    router.get("/takeout", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }
        try {
            const request = await store.findLatestForUser(Number(req.session.uid));
            return res.status(200).json({ request: takeoutRequestView(request, now()) });
        } catch (error) {
            logger.error("[takeout] Could not read the takeout request:", error?.message);
            return res.status(500).json(INTERNAL_ERROR);
        }
    });

    /**
     * @route POST /takeout
     * @description Asks for a takeout package. While a request is in
     *   progress, returns it instead of recording another one. A new request
     *   replaces the teacher's previous package, which stops being
     *   downloadable.
     * @returns 202 `{ request, created: true }` for a new request; 200
     *   `{ request, created: false }` for the one in progress; 401 without a
     *   session; 403 for any role other than a teacher, and for an
     *   administrator impersonating a teacher (IMPERSONATION_NOT_ALLOWED).
     */
    router.post("/takeout", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }
        if (req.session.impersonating) {
            return res.status(403).json(IMPERSONATION_NOT_ALLOWED);
        }
        try {
            const userId = Number(req.session.uid);
            const { request, created } = await store.createOrGetInProgress(userId, {
                sourceBaseUrl: requestSourceBaseUrl(req),
            });
            return res.status(created ? 202 : 200).json({
                request: takeoutRequestView(request, now()),
                created,
            });
        } catch (error) {
            logger.error("[takeout] Could not record the takeout request:", error?.message);
            return res.status(500).json(INTERNAL_ERROR);
        }
    });

    /**
     * Opens the package file of a downloadable request, or resolves to null
     * when it is not there.
     */
    async function openPackage(request) {
        const absolutePath = resolveTakeoutPackagePath(root, request.filePath);
        if (!absolutePath) {
            return null;
        }
        let handle;
        try {
            handle = await fileSystem.open(absolutePath, OPEN_FLAGS);
        } catch (error) {
            if (error?.code === "ENOENT" || error?.code === "ELOOP" || error?.code === "ENOTDIR") {
                logger.warn(`[takeout] The package of takeout ${request.id} is not on disk.`);
                return null;
            }
            throw error;
        }
        const stats = await handle.stat();
        if (!stats.isFile()) {
            await handle.close();
            return null;
        }
        return { handle, size: stats.size };
    }

    /**
     * @route GET /takeout/:id/download
     * @description Downloads a takeout package: only by the teacher who asked
     *   for it, only while it is ready and within its download period. Each
     *   download is recorded in `downloaded_at`. The file is streamed from the
     *   protected uploads root (`takeouts/<user_id>/<id>.zip`); it is not one
     *   of the protected uploads routes.
     * @returns 200 with the zip, `Content-Disposition: attachment` and
     *   `Cache-Control: private, no-store`; 404 for anyone else, a student,
     *   no session, an unknown or malformed id, a package not ready or past
     *   its period, and a file missing from disk; 403 for an administrator
     *   impersonating the teacher (IMPERSONATION_NOT_ALLOWED), as when asking
     *   for a package.
     */
    router.get("/takeout/:id/download", async (req, res) => {
        const session = req.session;
        if (!session?.uid || session.role !== "P") {
            return res.status(404).json(NOT_FOUND);
        }
        if (session.impersonating) {
            return res.status(403).json(DOWNLOAD_NOT_ALLOWED);
        }
        const requestId = String(req.params.id).toLowerCase();
        if (!REQUEST_ID_PATTERN.test(requestId)) {
            return res.status(404).json(NOT_FOUND);
        }
        const userId = Number(session.uid);

        let opened = null;
        try {
            const request = await store.findDownloadable(userId, requestId);
            opened = request ? await openPackage(request) : null;
            if (!opened || !(await store.recordDownload(userId, requestId))) {
                return res.status(404).json(NOT_FOUND);
            }

            const fileName = takeoutDownloadFileName(request);
            res.status(200).set({
                "Content-Type":           "application/zip",
                "Content-Length":         String(opened.size),
                "Content-Disposition":    `attachment; filename="${fileName}"`,
                "Cache-Control":          "private, no-store",
                "X-Content-Type-Options": "nosniff",
            });
            const stream = opened.handle.createReadStream();
            opened = null; // The stream closes the file.
            await pipeline(stream, res);
        } catch (error) {
            const reason = error?.code || error?.message;
            if (!res.headersSent) {
                logger.error("[takeout] Could not serve the takeout package:", reason);
                return res.status(500).json(INTERNAL_ERROR);
            }
            if (error?.code !== "ERR_STREAM_PREMATURE_CLOSE") {
                logger.warn("[takeout] A takeout download was interrupted:", reason);
            }
            res.destroy();
        } finally {
            await opened?.handle.close().catch(() => {});
        }
    });

    return router;
}

export default createTakeoutRouter();
