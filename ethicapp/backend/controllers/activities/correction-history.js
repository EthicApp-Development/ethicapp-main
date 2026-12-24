import express from "express";
import { requireRole } from "../../helpers/auth-helper.js";
import { requireSessionOwner } from "../../helpers/activity-owner-helper.js";
import { readCorrectionHistory } from "../../helpers/correction-history.js";
import { describeError } from "../../helpers/log-safety.js";

/**
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.requireOwner] requireSessionOwner's contract.
 * @param {Function} [dependencies.readHistory] readCorrectionHistory's contract.
 */
export function createCorrectionHistoryRouter({
    requireOwner = requireSessionOwner,
    readHistory = readCorrectionHistory,
} = {}) {
    const router = express.Router();

    /**
     * @route GET /activities/:session_id/corrections
     * @description The corrections made to a running activity (epic #1414,
     *   #1423, wave 4 contract 25), for the teacher's dashboard: the item
     *   revisions stored by text corrections and the phase restarts
     *   (helpers/correction-history.js). Only the activity's teacher reads
     *   them (role P, or an administrator impersonating them), with the
     *   owner check of the correction routes.
     * @returns 200 `{ items: [{ itemInstanceId, phaseId, phaseNumber,
     *   itemKey, revision, correctedAt, reason, superseded }], restarts:
     *   [{ id, phaseId, phaseNumber, restartedAt, reason,
     *   structuralCorrection, supersededInstances, closedRooms,
     *   cancelledJobs }] }`, both oldest first; `items` holds revisions from
     *   2 onwards (revision 1 is what the phase started with), `superseded`
     *   is true once a restart replaced the instance, and no entry names a
     *   user. 401; 403 for a role other than P; 404 `{ error: "Session not
     *   found." }` for an unknown session and another teacher's activity
     *   (#923), 404 ACTIVITY_NOT_FOUND for a session with no activity.
     */
    router.get("/activities/:session_id/corrections", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }

        try {
            const owner = await requireOwner(req, res, req.params.session_id);
            if (!owner) {
                return;
            }

            const history = await readHistory(owner.sessionId);
            if (!history) {
                return res.status(404).json({
                    error: "The session has no activity.",
                    code:  "ACTIVITY_NOT_FOUND",
                });
            }
            return res.status(200).json({ items: history.items, restarts: history.restarts });
        } catch (error) {
            console.error("Error reading an activity's corrections:", describeError(error));
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    return router;
}

export default createCorrectionHistoryRouter();
