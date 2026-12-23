import express from "express";
import { requireRole } from "../../helpers/auth-helper.js";
import { requireSessionOwner } from "../../helpers/activity-owner-helper.js";
import defaultActivityCorrector, {
    isDesignKey,
    phaseReferenceOf,
} from "../../helpers/activity-corrections-helper.js";
import { TEXT_CONTENT_TYPES } from "../../../common/modules/text-content-types.js";

// The longest reason a teacher may give for an item correction.
export const MAX_CORRECTION_REASON_LENGTH = 1000;

// Machine codes of the answers of these routes (epic #1414, #1418).
export const CORRECTION_CODES = Object.freeze({
    INVALID_REQUEST:      "invalid-request",
    ACTIVITY_NOT_FOUND:   "activity-not-found",
    PHASE_NOT_FOUND:      "phase-not-found",
    ITEM_NOT_FOUND:       "item-not-found",
    ACTIVITY_FINISHED:    "activity-finished",
    ACTIVITY_ARCHIVED:    "activity-archived",
    ITEM_SUPERSEDED:      "item-superseded",
    PHASE_FINISHED:       "phase-finished",
    PHASE_STARTED:        "phase-started",
    INVALID_CORRECTION:   "invalid-correction",
    STRUCTURAL_CHANGE:    "structural-change",
    INVALID_CONTENT_TYPE: "invalid-content-type",
});

const CODES = CORRECTION_CODES;
const SESSION_NOT_FOUND = Object.freeze({ error: "Session not found." });

function badRequest(res, error) {
    return res.status(400).json({ error, code: CODES.INVALID_REQUEST });
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function positiveInteger(value) {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}

// The reason of an item correction: trimmed, null when missing or empty.
// Undefined when it is not a string or too long.
function reasonOf(body) {
    if (body?.reason === undefined || body.reason === null) {
        return null;
    }
    if (typeof body.reason !== "string") {
        return undefined;
    }
    const reason = body.reason.trim();
    if (reason.length > MAX_CORRECTION_REASON_LENGTH) {
        return undefined;
    }
    return reason || null;
}

// The status and body of each outcome other than "corrected" and "unchanged"
// (helpers/activity-corrections-helper.js).
function refusal(result) {
    switch (result.status) {
    // Another teacher's activity is answered as an unknown one (#923).
    case "not_found":
        return [404, SESSION_NOT_FOUND];
    case "not_launched":
        return [404, { error: "The session has no activity.", code: CODES.ACTIVITY_NOT_FOUND }];
    case "phase_not_found":
        return [404, { error: "Phase not found.", code: CODES.PHASE_NOT_FOUND }];
    case "item_not_found":
        return [404, { error: "Item not found.", code: CODES.ITEM_NOT_FOUND }];
    case "finished":
        return [409, { error: "The activity is finished.", code: CODES.ACTIVITY_FINISHED }];
    case "archived":
        return [409, { error: "The activity is archived.", code: CODES.ACTIVITY_ARCHIVED }];
    case "superseded":
        return [409, {
            error: "The item instance was superseded by a phase restart.",
            code:  CODES.ITEM_SUPERSEDED,
        }];
    case "phase_finished":
        return [409, { error: "The phase is finished.", code: CODES.PHASE_FINISHED }];
    case "phase_started":
        return [409, {
            error:   "The phase has started: correct its item instances instead.",
            code:    CODES.PHASE_STARTED,
            phaseId: result.phaseId ?? null,
        }];
    case "invalid":
        return [422, {
            error:  "The correction is not valid.",
            code:   CODES.INVALID_CORRECTION,
            errors: result.errors,
        }];
    // The client may offer a restart with the structural correction
    // (sub-issue 06).
    case "structural":
        return [422, {
            error:         "The correction changes more than text.",
            code:          CODES.STRUCTURAL_CHANGE,
            changedFields: result.changedFields,
        }];
    default:
        throw new Error(`Unknown correction outcome: ${result.status}`);
    }
}

// The answer of a correction: 200 with the result, without the definition
// it replaced (which only the after-commit hook needs), or a refusal.
function answer(res, result) {
    if (result.status === "corrected" || result.status === "unchanged") {
        const body = { ...result };
        delete body.before;
        return res.status(200).json(body);
    }
    const [status, body] = refusal(result);
    return res.status(status).json(body);
}

/**
 * @param {Object} [dependencies]
 * @param {{ correctItemInstance: Function, correctSnapshotItem: Function,
 *     correctPhaseInstructions: Function }} [dependencies.corrector]
 *     helpers/activity-corrections-helper.js
 */
export function createCorrectionsRouter({ corrector = defaultActivityCorrector } = {}) {
    const router = express.Router();

    /**
     * @route PATCH /activities/:session_id/items/:item_instance_id
     * @description Corrects the text of an item instance of a running
     *   activity (epic #1414, #1418), with or without responses: the instance
     *   gets a new revision with its author, time and reason
     *   (`item_instance_revisions`, V59), and the activity's design snapshot
     *   the same definition. Earlier responses keep the revision they
     *   answered; participants are not asked to answer again. After the
     *   commit the students' cached state is dropped and `onItemsCorrected`
     *   is sent to the students and the teacher. Only the activity's owner
     *   may do it (role P, or an administrator impersonating them).
     * @body {{ definition: Object, reason?: string|null }} The whole corrected
     *   definition; only its text fields may change (the item type's
     *   correction rules in services/item-types/). `reason` is optional, at
     *   most MAX_CORRECTION_REASON_LENGTH characters.
     * @returns 200 `{ status: "corrected"|"unchanged", sessionId, phaseId,
     *   phaseNumber, phaseKey, itemInstance: { id, itemKey, revision,
     *   definition }, change: { kind: "text"|"none", changedFields } }`
     *   ("unchanged" writes nothing); 400 `invalid-request`; 401; 403 for a
     *   role other than P; 404 `{ error: "Session not found." }` for an
     *   unknown session and another teacher's activity (#923), 404
     *   `activity-not-found` or `item-not-found`; 409 `activity-finished`,
     *   `activity-archived` or `item-superseded`; 422 `invalid-correction`
     *   with the registry's `errors`, or `structural-change` with
     *   `changedFields`.
     */
    router.patch("/activities/:session_id/items/:item_instance_id", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }
        const definition = req.body?.definition;
        if (!isPlainObject(definition)) {
            return badRequest(res, "definition must be an object.");
        }
        const reason = reasonOf(req.body);
        if (reason === undefined) {
            return badRequest(res, "reason must be a string of at most "
                + `${MAX_CORRECTION_REASON_LENGTH} characters.`);
        }

        try {
            const owner = await requireSessionOwner(req, res, req.params.session_id);
            if (!owner) {
                return;
            }
            const itemInstanceId = positiveInteger(req.params.item_instance_id);
            if (itemInstanceId === null) {
                return answer(res, { status: "item_not_found" });
            }
            return answer(res, await corrector.correctItemInstance({
                sessionId: owner.sessionId,
                itemInstanceId,
                teacherId: req.session.uid,
                definition,
                reason,
            }));
        } catch (error) {
            console.error("Error correcting an item instance:", error);
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    /**
     * @route PATCH /activities/:session_id/phases/:phase_id/items/:item_key
     * @description Corrects the text of an item of a phase not started yet
     *   (epic #1414, #1418), which has no item instance: only the activity's
     *   design snapshot changes, with the item instance route's rules, and no
     *   revision is stored. The phase starts with the corrected item at
     *   revision 1. `phase_id` is the snapshot phase's key; the `stages` id
     *   of a phase that started is accepted too, and refused with
     *   `phase-started`. Only the activity's owner may do it.
     * @body {{ definition: Object }} The whole corrected definition. A
     *   `reason` is checked as for the item instance route and not stored.
     * @returns 200 `{ status: "corrected"|"unchanged", sessionId, phaseId:
     *   null, phaseNumber, phaseKey, item: { key, type, definitionSchema,
     *   definition }, change }`; 400 `invalid-request`; 401; 403; 404 as the
     *   item instance route, and `phase-not-found`; 409 `activity-finished`,
     *   `activity-archived` or `phase-started` (with the phase's `phaseId`);
     *   422 as the item instance route.
     */
    router.patch("/activities/:session_id/phases/:phase_id/items/:item_key", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }
        const definition = req.body?.definition;
        if (!isPlainObject(definition)) {
            return badRequest(res, "definition must be an object.");
        }
        if (reasonOf(req.body) === undefined) {
            return badRequest(res, "reason must be a string of at most "
                + `${MAX_CORRECTION_REASON_LENGTH} characters.`);
        }

        try {
            const owner = await requireSessionOwner(req, res, req.params.session_id);
            if (!owner) {
                return;
            }
            const phase = phaseReferenceOf(req.params.phase_id);
            if (phase === null) {
                return answer(res, { status: "phase_not_found" });
            }
            if (!isDesignKey(req.params.item_key)) {
                return answer(res, { status: "item_not_found" });
            }
            return answer(res, await corrector.correctSnapshotItem({
                sessionId: owner.sessionId,
                phase,
                itemKey:   req.params.item_key,
                teacherId: req.session.uid,
                definition,
            }));
        } catch (error) {
            console.error("Error correcting an item of a phase not started:", error);
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    /**
     * @route PATCH /activities/:session_id/phases/:phase_id/instructions
     * @description Corrects the instructions of the phase in progress or of
     *   a phase not started yet (epic #1414, #1418), in the activity's design
     *   snapshot only. A finished phase is refused. After the commit the
     *   students' cached state is dropped and `onItemsCorrected` is sent with
     *   `items: []` and `instructionsCorrected: true`. `phase_id` is the
     *   `stages` id of a phase that started or the snapshot phase's key.
     *   Only the activity's owner may do it.
     * @body {{ instructions: string, instructionsContentType?: string }} A
     *   missing content type keeps the phase's; a given one must be one the
     *   design schema accepts (`text/plain` or `text/markdown`).
     * @returns 200 `{ status: "corrected"|"unchanged", sessionId, phaseId,
     *   phaseNumber, phaseKey, instructions, instructionsContentType, change:
     *   { kind: "text"|"none", changedFields } }` (`phaseId` null for a
     *   phase not started); 400 `invalid-request`; 401; 403; 404 `{ error:
     *   "Session not found." }`, `activity-not-found` or `phase-not-found`;
     *   409 `activity-finished`, `activity-archived` or `phase-finished`; 422
     *   `invalid-content-type`, or `invalid-correction` with `errors`.
     */
    router.patch("/activities/:session_id/phases/:phase_id/instructions", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }
        const instructions = req.body?.instructions;
        if (typeof instructions !== "string") {
            return badRequest(res, "instructions must be a string.");
        }
        const instructionsContentType = req.body?.instructionsContentType;
        if (instructionsContentType !== undefined
            && !TEXT_CONTENT_TYPES.includes(instructionsContentType)) {
            return res.status(422).json({
                error:    "instructionsContentType is not a content type the design accepts.",
                code:     CODES.INVALID_CONTENT_TYPE,
                accepted: TEXT_CONTENT_TYPES,
            });
        }

        try {
            const owner = await requireSessionOwner(req, res, req.params.session_id);
            if (!owner) {
                return;
            }
            const phase = phaseReferenceOf(req.params.phase_id);
            if (phase === null) {
                return answer(res, { status: "phase_not_found" });
            }
            return answer(res, await corrector.correctPhaseInstructions({
                sessionId: owner.sessionId,
                phase,
                teacherId: req.session.uid,
                instructions,
                instructionsContentType,
            }));
        } catch (error) {
            console.error("Error correcting a phase's instructions:", error);
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    return router;
}

export default createCorrectionsRouter();
