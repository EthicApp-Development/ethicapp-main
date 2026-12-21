import express from "express";
import { requireRole } from "../../helpers/auth-helper.js";
import { requireSessionOwner } from "../../helpers/activity-owner-helper.js";
import { readResponseHistory } from "../../helpers/response-store.js";
import { describeError } from "../../helpers/log-safety.js";

/**
 * A participant's response history in an activity (#1372, epic #1364,
 * roadmap #1294 decision "Response history"), for the teacher's dashboard.
 * The React dashboard (#904) shows it; this is its API.
 *
 * GET /activities/:session_id/users/:user_id/responses/history
 *
 * Only the activity's teacher reads it: role P first (403), then the owner
 * check of the other teacher endpoints (requireSessionOwner), which answers
 * another teacher's activity, an anonymized teacher and an unknown session
 * with the same 404.
 *
 * 200 `{ sessionId, userId, items }`. `items` lists every item instance the
 * participant answered, superseded ones included, in phase and item order;
 * each has every iteration of the participant's response to it, from the
 * first:
 *
 *     {
 *       itemInstanceId, phaseId, phaseNumber, itemKey, itemType, position,
 *       revision,       // the instance's current revision
 *       supersededAt,   // null unless a phase restart replaced the instance
 *       responses: [{
 *         responseId, iteration, itemRevision, responseSchema, body,
 *         groupId, submittedAt
 *       }]
 *     }
 *
 * `itemRevision` is the revision the participant answered; `body` follows
 * `responseSchema` (for a semantic differential, `{ value, justification? }`).
 * A participant without responses, or a user who is not a participant, gets
 * no items.
 */

function positiveInteger(value) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/**
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.requireOwner] requireSessionOwner's contract.
 * @param {Function} [dependencies.readHistory] readResponseHistory's contract.
 */
export function createResponseHistoryRouter({
    requireOwner = requireSessionOwner,
    readHistory = readResponseHistory,
} = {}) {
    const historyRouter = express.Router();

    const path = "/activities/:session_id/users/:user_id/responses/history";
    historyRouter.get(path, async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }

        const userId = positiveInteger(req.params.user_id);
        if (userId === null) {
            return res.status(400).json({ error: "Invalid user ID." });
        }

        try {
            const owner = await requireOwner(req, res, req.params.session_id);
            if (!owner) {
                return;
            }

            const items = await readHistory(owner.sessionId, userId);
            return res.status(200).json({ sessionId: owner.sessionId, userId, items });
        } catch (error) {
            console.error("Error reading a participant's response history:",
                describeError(error));
            return res.status(500).json({ error: "Internal server error." });
        }
    });

    return historyRouter;
}

export default createResponseHistoryRouter();
