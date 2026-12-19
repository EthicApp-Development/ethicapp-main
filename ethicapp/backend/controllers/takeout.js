import express from "express";
import { requireRole } from "../helpers/auth-helper.js";
import {
    TAKEOUT_STATUS,
    takeoutRequestsStore,
} from "../services/takeout/takeout-requests.store.js";

/**
 * A teacher's takeout package of their cases, designs and activities (epic
 * #1296, #1299): ask for one and read its status. The package is built in
 * the background (services/takeout/takeout-processor.js); its download is
 * #1302.
 *
 * Both routes act on the session's own account only: no id comes from the
 * client. Writes go through the same-origin check of every teacher POST
 * (middleware/requireSameOriginWrites.js). Errors carry a stable `code` for
 * the page to translate.
 */

const IMPERSONATION_NOT_ALLOWED = Object.freeze({
    error: "A takeout package cannot be requested while impersonating a teacher.",
    code:  "IMPERSONATION_NOT_ALLOWED",
});
const INTERNAL_ERROR = Object.freeze({
    error: "Internal server error",
    code:  "INTERNAL_ERROR",
});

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
 * @param {{ error: Function }} [dependencies.logger]
 */
export function createTakeoutRouter({
    store = takeoutRequestsStore,
    now = Date.now,
    logger = console,
} = {}) {
    const router = express.Router();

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
            const { request, created } = await store.createOrGetInProgress(Number(req.session.uid));
            return res.status(created ? 202 : 200).json({
                request: takeoutRequestView(request, now()),
                created,
            });
        } catch (error) {
            logger.error("[takeout] Could not record the takeout request:", error?.message);
            return res.status(500).json(INTERNAL_ERROR);
        }
    });

    return router;
}

export default createTakeoutRouter();
