"use strict";

import express from "express";
import { requireRole } from "../../helpers/auth-helper.js";
import { requirePhaseOwner, requireSessionOwner } from "../../helpers/activity-owner-helper.js";
import defaultPhaseStarter from "../../helpers/phase-start-helper.js";
import defaultPhaseRestarter, {
    RESTART_REASON_MAX_LENGTH,
    normalizeRestartReason,
} from "../../helpers/phase-restart-helper.js";
import {
    MISSING_CASE_INPUTS_CODE,
    missingCaseInputsProblem,
} from "../../services/case-input-validation.service.js";

// The status and body of each outcome other than "started"
// (helpers/phase-start-helper.js).
function refusal(result) {
    switch (result.status) {
    // Another teacher's activity is answered as an unknown one (#923).
    case "forbidden":
    case "not_found":
        return [404, { error: "Session not found." }];
    case "not_launched":
        return [404, { error: "The session has no activity.", code: "ACTIVITY_NOT_FOUND" }];
    case "finished":
        return [409, { error: "The activity is finished.", code: "ACTIVITY_FINISHED" }];
    case "stale":
        return [409, {
            error:              "The activity is no longer at the expected phase.",
            code:               "PHASE_CHANGED",
            currentPhaseNumber: result.currentPhaseNumber,
        }];
    case "no_next_phase":
        return [409, {
            error:              "The design has no phase after the current one.",
            code:               "NO_NEXT_PHASE",
            currentPhaseNumber: result.currentPhaseNumber,
        }];
    case "invalid_design":
        return [422, { error: result.problem, code: "INVALID_PHASE_DESIGN" }];
    // The phase's services require a case input that the case's analyses do
    // not provide (#1220); `missing` says which, for the teacher.
    case "missing_case_inputs":
        return [422, {
            error:       missingCaseInputsProblem(result),
            code:        MISSING_CASE_INPUTS_CODE,
            phaseNumber: result.phaseNumber,
            missing:     result.missing,
        }];
    default:
        throw new Error(`Unknown phase start outcome: ${result.status}`);
    }
}

function expectedPhaseNumberOf(body) {
    const value = body?.expectedPhaseNumber;
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

const PHASE_NOT_FOUND = [404, { error: "Phase not found.", code: "PHASE_NOT_FOUND" }];

// The status and body of each restart outcome other than "restarted"
// (helpers/phase-restart-helper.js). The structural correction route answers
// the restart it runs with it too (controllers/activities/corrections.js).
export function restartRefusal(result) {
    switch (result.status) {
    // Another teacher's activity is answered as an unknown one (#923).
    case "not_found":
    case "phase_not_found":
        return PHASE_NOT_FOUND;
    case "not_launched":
        return [404, { error: "The session has no activity.", code: "ACTIVITY_NOT_FOUND" }];
    case "finished":
        return [409, { error: "The activity is finished.", code: "ACTIVITY_FINISHED" }];
    case "archived":
        return [409, { error: "The activity is archived.", code: "ACTIVITY_ARCHIVED" }];
    case "not_current":
        return [409, {
            error: "Only the activity's current phase can be restarted.",
            code:  "PHASE_NOT_CURRENT",
        }];
    case "changed":
        return [409, {
            error:     "The phase was restarted since it was read.",
            code:      "PHASE_RESTARTED",
            startedAt: result.startedAt,
        }];
    case "invalid_design":
        return [422, { error: result.problem, code: "INVALID_PHASE_DESIGN" }];
    default:
        throw new Error(`Unknown phase restart outcome: ${result.status}`);
    }
}

// undefined when absent, null when null, a valid time's ISO string, or false
// when it is not a time. The structural correction route reads it too
// (controllers/activities/corrections.js).
export function expectedStartedAtOf(body) {
    if (!body || !Object.hasOwn(body, "expectedStartedAt")) {
        return undefined;
    }
    const value = body.expectedStartedAt;
    if (value === null) {
        return null;
    }
    if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
        return false;
    }
    return new Date(value).toISOString();
}

/**
 * @param {Object} [dependencies]
 * @param {{ startNextPhase: Function }} [dependencies.phaseStarter]
 * @param {{ restartPhase: Function }} [dependencies.phaseRestarter]
 */
export function createPhaseStartRouter({
    phaseStarter = defaultPhaseStarter,
    phaseRestarter = defaultPhaseRestarter,
} = {}) {
    const router = express.Router();

    /**
     * @route POST /activities/:session_id/phases/next
     * @description Starts the activity's next phase (#906), its first one
     *   included: the phase, its items and, for a team phase, its groups are
     *   created from the stored design, and the activity moves to it, in one
     *   transaction. Only the activity's teacher may do it.
     * @body {{ expectedPhaseNumber: number }} The number of the phase the
     *   teacher sees as current, 0 before the first phase. Any other field,
     *   such as the phase's settings, is ignored.
     * @returns 201 `{ status: "ok", phase: { id, number } }`; 409 with `code`
     *   PHASE_CHANGED (and `currentPhaseNumber`) when the activity is no longer
     *   at that phase, ACTIVITY_FINISHED or NO_NEXT_PHASE; 422
     *   INVALID_PHASE_DESIGN when the design's phase cannot be started, and
     *   MISSING_CASE_INPUTS (with `phaseNumber` and `missing`) when its
     *   services require a case input the case's analyses do not provide
     *   (#1220).
     */
    router.post("/activities/:session_id/phases/next", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }

        const expectedPhaseNumber = expectedPhaseNumberOf(req.body);
        if (expectedPhaseNumber === null) {
            return res.status(400).json({
                error: "expectedPhaseNumber must be a non-negative integer.",
            });
        }

        try {
            const owner = await requireSessionOwner(req, res, req.params.session_id);
            if (!owner) {
                return;
            }

            const result = await phaseStarter.startNextPhase({
                sessionId: owner.sessionId,
                teacherId: req.session.uid,
                expectedPhaseNumber,
            });

            if (result.status === "started") {
                return res.status(201).json({ status: "ok", phase: result.phase });
            }

            const [status, body] = refusal(result);
            return res.status(status).json(body);
        } catch (error) {
            console.error("Error starting the next phase:", error);
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    /**
     * @route POST /activities/:session_id/phases/:phase_id/restart
     * @description Restarts the activity's current phase (epic #1414, #1417):
     *   its item instances are superseded and new ones made from the stored
     *   design, its chat rooms are closed and new ones opened for the same
     *   groups, its pending AI service jobs are cancelled, its clock starts
     *   again and the restart is logged, in one transaction
     *   (helpers/phase-restart-helper.js). Responses and messages of the old
     *   run are kept. Once committed, participants and the teacher get
     *   `onPhaseTransition` with `reason: "restart"` and `onPhaseClock`, and
     *   the `phase-ended` and `phase-started` hooks are dispatched with
     *   `reason: "restart"`. Only the activity's teacher may do it.
     * @body {{ reason?: string|null, expectedStartedAt?: string|null }}
     *   `reason`, the teacher's note, is trimmed and stored, at most
     *   RESTART_REASON_MAX_LENGTH (500) characters. `expectedStartedAt` is
     *   the phase's start the teacher sees (the clock's `startedAt`); when
     *   given, the restart is refused if the phase started again since. Only
     *   `expectedStartedAt` makes a repeated request safe, and the dashboard
     *   always sends it. Without it the start is read when the request
     *   arrives, so a second request restarts the phase once more unless it
     *   read the start before the first one committed.
     * @returns 200 `{ status: "ok", phase: { id, number }, clock: { startedAt,
     *   endsAt }, restart: { id, restartedAt, supersededInstances,
     *   createdInstances, closedRooms, openedRooms, cancelledJobs } }`; 400
     *   INVALID_REQUEST for an invalid body; 404 PHASE_NOT_FOUND for an
     *   unknown phase, another teacher's or one of another session; 409 with
     *   `code` PHASE_NOT_CURRENT, ACTIVITY_FINISHED, ACTIVITY_ARCHIVED or
     *   PHASE_RESTARTED (with the phase's `startedAt`)
     *   when another restart came first; 422 INVALID_PHASE_DESIGN when the
     *   design's phase can no longer be materialized.
     */
    router.post("/activities/:session_id/phases/:phase_id/restart", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }

        const reason = normalizeRestartReason(req.body?.reason);
        if (reason === undefined) {
            return res.status(400).json({
                error: `reason must be text of at most ${RESTART_REASON_MAX_LENGTH} characters.`,
                code:  "INVALID_REQUEST",
            });
        }
        const expectedStartedAt = expectedStartedAtOf(req.body);
        if (expectedStartedAt === false) {
            return res.status(400).json({
                error: "expectedStartedAt must be a time or null.",
                code:  "INVALID_REQUEST",
            });
        }

        try {
            const owner = await requirePhaseOwner(req, res, req.params.phase_id);
            if (!owner) {
                return;
            }
            if (owner.sessionId !== Number(req.params.session_id)) {
                const [status, body] = PHASE_NOT_FOUND;
                return res.status(status).json(body);
            }

            const result = await phaseRestarter.restartPhase({
                sessionId: owner.sessionId,
                phaseId:   owner.phaseId,
                teacherId: req.session.uid,
                reason,
                expectedStartedAt,
            });

            if (result.status === "restarted") {
                const { restart } = result;
                return res.status(200).json({
                    status:  "ok",
                    phase:   result.phase,
                    clock:   result.clock,
                    restart: {
                        id:                  restart.id,
                        restartedAt:         restart.restartedAt,
                        supersededInstances: restart.supersededInstances,
                        createdInstances:    restart.createdInstances,
                        closedRooms:         restart.closedRooms,
                        openedRooms:         restart.openedRooms,
                        cancelledJobs:       restart.cancelledJobs,
                    },
                });
            }

            const [status, body] = restartRefusal(result);
            return res.status(status).json(body);
        } catch (error) {
            console.error("Error restarting a phase:", error);
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    return router;
}

export default createPhaseStartRouter();
