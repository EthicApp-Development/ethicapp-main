import express from "express";
import { requireRole } from "../../helpers/auth-helper.js";
import { requireSessionOwner } from "../../helpers/activity-owner-helper.js";
import {
    listServicesNotRunning,
    readActivityLaunch,
    servicesNotRunningAtLaunch,
} from "../../helpers/ai-service-launch-notice.js";
import { describeError } from "../../helpers/log-safety.js";

/**
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.requireOwner] requireSessionOwner's contract.
 * @param {Function} [dependencies.readLaunch] readActivityLaunch's contract.
 * @param {Function} [dependencies.list] listServicesNotRunning's contract.
 * @param {{ error: Function }} [dependencies.logger]
 */
export function createLaunchNoticeRouter({
    requireOwner = requireSessionOwner,
    readLaunch = readActivityLaunch,
    list = listServicesNotRunning,
    logger = console,
} = {}) {
    const router = express.Router();

    /**
     * @route GET /activities/:session_id/launch-notice
     * @description The AI services that the activity's design enables and
     *   that will not run in it (#1524, epic #1502): the launch notice that
     *   POST /activities answers as `servicesNotRunning` (#815), computed
     *   again from the activity's design, the AI service policy version its
     *   launch pinned and its AI services switch (#970), so the dashboard
     *   shows it after a reload too. It follows the installation's current
     *   state: an AI Additions connection added after launch removes its
     *   services from the list. Only the activity's teacher reads it (role
     *   P, or an administrator impersonating them), with the owner check of
     *   the activity's other endpoints.
     * @returns 200 `{ servicesNotRunning: [{ id, ui: { translations } }] }`
     *   in design order; empty for an activity launched with its AI services
     *   turned off, and when the services cannot be listed (logged). 401; 403
     *   for a role other than P; 404 `{ error: "Session not found." }` for an
     *   unknown session and another teacher's activity (#923), 404
     *   ACTIVITY_NOT_FOUND for a session with no activity.
     */
    router.get("/activities/:session_id/launch-notice", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }

        try {
            const owner = await requireOwner(req, res, req.params.session_id);
            if (!owner) {
                return;
            }

            const launch = await readLaunch(owner.sessionId);
            if (!launch) {
                return res.status(404).json({
                    error: "The session has no activity.",
                    code:  "ACTIVITY_NOT_FOUND",
                });
            }
            const servicesNotRunning = await servicesNotRunningAtLaunch(launch, { list, logger });
            return res.status(200).json({ servicesNotRunning });
        } catch (error) {
            logger.error("Error reading an activity's launch notice:", describeError(error));
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    return router;
}

export default createLaunchNoticeRouter();
