"use strict";

import express from "express";
import { requireRole } from "../../helpers/auth-helper.js";
import { requireSessionOwnerOrParticipant } from "../../helpers/activity-owner-helper.js";
import * as StudentActivityStatusHelper from "../../helpers/student-activity-state-helper.js";
import { teacherNotifications } from "../../config/socket.config.js";
import {
    ITEM_SUPERSEDED_REFUSAL,
    evaluateStudentResponse,
} from "../../helpers/student-response-policy.js";
import { dispatchPhaseHook } from "../../helpers/external-service-dispatch.js";
import { studentResponseHookContext } from "../../helpers/hook-dispatch-contexts.js";
import { describeError } from "../../helpers/log-safety.js";
import { validateResponse } from "../../services/item-types/index.js";
import { ItemSupersededError, storeResponse } from "../../helpers/response-store.js";
import { responseSubmittedNotification } from "../../helpers/teacher-activity-responses.js";
import {
    RESPONSE_REQUEST_CODES,
    parseResponseRequest,
    responseMessageLocale,
    responseRefusal,
} from "../../helpers/student-response-request.js";

const router = express.Router();

router.get("/activities/:session_id/current_phase_state", async (req, res) => {
    const sessionId = Number(req.params.session_id);
    const invalidate = req.query.invalidate === "true";

    // Only students call this endpoint: a wrong role is refused before any
    // lookup.
    if (!requireRole(req, res, "A")) {
        return;
    }

    if (!sessionId || isNaN(sessionId)) {
        return res.status(400).json({ error: "Invalid session ID." });
    }

    try {
        // Only a student enrolled in the session reads its state or flushes
        // its caches with `invalidate`; anyone else gets the 404 of an
        // unknown session (#926).
        if (!await requireSessionOwnerOrParticipant(req, res, sessionId)) {
            return;
        }

        const { descriptor } = await StudentActivityStatusHelper.
            getCachedStudentActivityDescriptor(sessionId, invalidate);
        const currentPhaseId = Number(descriptor?.currentPhaseId);

        if (!currentPhaseId || isNaN(currentPhaseId)) {
            return res.status(404).json({ error: "No active phase found for this session." });
        }

        // With the open chat room of the student's group (#1377).
        const initialPhaseState = await StudentActivityStatusHelper.buildInitialPhaseState(
            currentPhaseId, { userId: Number(req.session?.uid) });
        return res.status(200).json(initialPhaseState);
    } catch (error) {
        console.error(`Error retrieving current phase state for session ${sessionId}:`, error);
        return res.status(500).json({ error: "Internal server error." });
    }
});

router.get("/activities/:id/users/:user_id/full_state", async (req, res) => {
    const sessionId = Number(req.params.id);
    const userId = Number(req.params.user_id);
    const invalidate = req.query.invalidate === "true";

    // Only students call this endpoint: a wrong role is refused before any
    // lookup.
    if (!requireRole(req, res, "A")) {
        return;
    }

    if (!sessionId || !userId) {
        return res.status(400).json({ error: "Invalid session ID or user ID." });
    }

    try {
        // Only a student enrolled in the session, asking for their own state,
        // reads it or flushes its caches with `invalidate`. Another user's id,
        // a session the student is not enrolled in and an unknown one all get
        // the same 404 (#926).
        if (!await requireSessionOwnerOrParticipant(req, res, sessionId, {
            subjectUserId: userId,
        })) {
            return;
        }

        const { descriptor } = await StudentActivityStatusHelper.
            getCachedStudentActivityDescriptor(sessionId, invalidate);

        if (!descriptor || !descriptor.design) {
            return res.status(404).json({ error: "Descriptor not found for the given session." });
        }

        const { phases } = await StudentActivityStatusHelper.
            getCachedStudentActivityPhases(sessionId, invalidate);

        if (!phases || phases.length === 0) {
            return res.status(404).json({ error: "No phases found for the given session." });
        }

        // Tasks are the phases' item instances, responses the latest
        // iteration of the student's responses to them (#1372).
        const phasesWithTasks = await StudentActivityStatusHelper.
            getCachedStudentActivityTasks(sessionId, phases, invalidate);

        const phasesWithResponses = await StudentActivityStatusHelper.
            getCachedStudentActivityResponses(sessionId, userId, phasesWithTasks, invalidate);

        const phasesWithPeerResponses = await StudentActivityStatusHelper.
            getCachedStudentActivityPeerResponses(
                sessionId, userId, phasesWithResponses, invalidate);

        const phasesWithGroups = await StudentActivityStatusHelper.getCachedStudentActivityGroups(
            sessionId,
            userId,
            phasesWithPeerResponses,
            invalidate
        );

        // Each phase names the open chat room of the student's group there
        // (`chatRoomId`, #1377). No chat message is part of the state: the
        // student's chat reads its own group's messages through
        // GET /chat_rooms/:id/messages (#1122).
        const phasesWithChatRooms = await StudentActivityStatusHelper.
            withParticipantChatRooms(phasesWithGroups, userId);

        const state = {
            descriptor,
            phases: phasesWithChatRooms
        };

        return res.status(200).json({ state });
    } catch (error) {
        console.error(`Error generating full state for session ID ${sessionId}, user ID ${userId}:`, error);
        return res.status(500).json({ error: "Internal server error." });
    }
});

// The student's response to an item instance of the current phase (#1372,
// epic #1364). The body is `{ itemInstanceId, body }`, or, until the student
// app renders items by type (#1377), the v1 body `{ phaseId, questionId,
// value, justification }` with the item instance id as `questionId`
// (helpers/student-response-request.js).
//
// Role A is checked before any lookup (403); the response policy then
// refuses, with a code, a session the student is not enrolled in, a finished
// or archived activity, a phase that is not the current one and an item
// instance outside it (#927), or superseded by a phase restart (409
// ITEM_SUPERSEDED, epic #1414). The store answers the same 409 when a
// restart supersedes the instance between the policy's read and the write
// (helpers/response-store.js, #1430). The item type registry validates the body
// against the instance's definition (validateResponse); a refusal is a 400
// with one localized message (es_CL or en_US, from Accept-Language) and no
// schema report. A refusal writes nothing, notifies no teacher and
// dispatches no hook.
//
// An accepted response is appended to the participant's history of the item
// instance as its next iteration (helpers/response-store.js), and answered
// with 201 and the stored row. An identical resubmission (same normalized
// body and item revision as the latest iteration) stores nothing, notifies
// no teacher, dispatches no hook, and is answered with 200 and that row.
//
// Just after an automatic advance, the policy also accepts a response to the
// previous phase (#1114). It is stored against that phase, and the teacher's
// dashboard is told with that phase's id, so it lands under that phase. The
// student-response-submitted hook is not dispatched for it: the phase-ended
// hook already closed that phase's AI services (the ATS tutor's sessions,
// for one), and a response hook would open a tutor session again for a
// phase that is over, which no phase-ended would close.
router.post("/activities/:id/response", async (req, res) => {
    const sessionId = Number(req.params.id);
    const userId = Number(req.session?.uid);

    if (!requireRole(req, res, "A")) {
        return;
    }

    if (!sessionId || isNaN(sessionId)) {
        return res.status(400).json({ error: "Invalid session ID." });
    }

    if (!userId || isNaN(userId)) {
        return res.status(401).json({ error: "Unauthorized user." });
    }

    const locale = responseMessageLocale(req.acceptsLanguages());
    const request = parseResponseRequest(req.body, locale);
    if (!request.ok) {
        return res.status(request.status).json({ error: request.error, code: request.code });
    }

    try {
        const decision = await evaluateStudentResponse({
            sessionId,
            userId,
            itemInstanceId: request.itemInstanceId,
            phaseId:        request.phaseId,
        });
        if (!decision.allowed) {
            return res.status(decision.status).json({ error: decision.error, code: decision.code });
        }

        const { phaseId, previousPhase, itemInstance } = decision;
        const validation = validateResponse({
            itemType:   itemInstance.itemType,
            definition: itemInstance.definition,
            body:       request.body,
        });
        if (!validation.ok) {
            const refused = responseRefusal(validation.errors, {
                definition: itemInstance.definition,
                locale,
            });
            if (refused.code === RESPONSE_REQUEST_CODES.ITEM_NOT_ANSWERABLE) {
                // Codes and paths only: the body is the student's.
                console.warn("[responses] An item instance refused a response for its own state.",
                    JSON.stringify({
                        itemInstanceId: itemInstance.id,
                        errors:         validation.errors.map(({ code, path }) => ({ code, path })),
                    }));
            }
            return res.status(refused.status).json({ error: refused.error, code: refused.code });
        }

        const { response, created } = await responseSubmissionEffects.store({
            itemInstance,
            userId,
            responseSchema: validation.responseSchema,
            body:           validation.response,
        });

        if (created) {
            responseSubmissionEffects.notifyTeacher(sessionId, phaseId,
                responseSubmittedNotification({ phaseId, itemInstance, response }));
            if (!previousPhase) {
                responseSubmissionEffects.dispatchHook({ phaseId, itemInstance, response });
            }
        }

        return res.status(created ? 201 : 200).json({
            status:   "ok",
            message:  "Response submitted successfully.",
            created,
            response: {
                id:             response.id,
                itemInstanceId: response.itemInstanceId,
                iteration:      response.iteration,
                itemRevision:   response.itemRevision,
                responseSchema: response.responseSchema,
                body:           response.body,
                submittedAt:    response.submittedAt,
            },
        });
    } catch (error) {
        if (error instanceof ItemSupersededError) {
            return res.status(ITEM_SUPERSEDED_REFUSAL.status).json({
                error: ITEM_SUPERSEDED_REFUSAL.error,
                code:  ITEM_SUPERSEDED_REFUSAL.code,
            });
        }
        console.error(`Error submitting student response for session ${sessionId}:`,
            describeError(error));
        return res.status(500).json({ error: "Internal server error." });
    }
});

// What an accepted response sets off, in an object so tests can observe it.
export const responseSubmissionEffects = {
    store:         storeResponse,
    notifyTeacher: emitResponseSubmittedNotification,
    dispatchHook:  dispatchStudentResponseHook,
};

// The v2 context of the stored response (helpers/hook-dispatch-contexts.js,
// #1376), dispatched to the phase's services whose `supportedItemTypes` name
// the item's type.
async function dispatchStudentResponseHook({ phaseId, itemInstance, response }) {
    try {
        const context = await studentResponseHookContext({ phaseId, itemInstance, response });
        await dispatchPhaseHook("student-response-submitted", context);
    } catch (error) {
        console.error("[external-services] Error dispatching student response hook.",
            describeError(error));
    }
}

function emitResponseSubmittedNotification(sessionId, phaseId, responsePayload) {
    if (!teacherNotifications?.responseSubmitted) {
        console.warn("Teacher socket notification service is not initialized.");
        return;
    }

    teacherNotifications.responseSubmitted(
        sessionId,
        phaseId,
        responsePayload
    );
}

export default router;
