import express from "express";
import { requireRole } from "../../helpers/auth-helper.js";
import { requireSessionOwner } from "../../helpers/activity-owner-helper.js";
import defaultActivityCorrector, {
    isDesignKey,
    phaseReferenceOf,
} from "../../helpers/activity-corrections-helper.js";
import defaultStructuralCorrector from "../../helpers/activity-structural-corrections.js";
import { expectedStartedAtOf, restartRefusal } from "./phase-start.js";
import {
    RESTART_REASON_MAX_LENGTH,
    normalizeRestartReason,
} from "../../helpers/phase-restart-helper.js";
import {
    MISSING_CASE_INPUTS_CODE,
    missingCaseInputsProblem,
} from "../../services/case-input-validation.service.js";
import { TEXT_CONTENT_TYPES } from "../../../common/modules/text-content-types.js";

// The longest reason a teacher may give for an item correction.
export const MAX_CORRECTION_REASON_LENGTH = 1000;

// Machine codes of the answers of these routes (epic #1414, #1418, #1420),
// UPPER_SNAKE as the codebase's route codes (wave 3 contract 18). A condition
// the restart route (controllers/activities/phase-start.js) names has its
// code there too, and the restart a structural correction runs is refused
// with that route's answers. The codes inside `errors[]` are the item type registry's
// and design validation's, in kebab-case.
export const CORRECTION_CODES = Object.freeze({
    INVALID_REQUEST:       "INVALID_REQUEST",
    ACTIVITY_NOT_FOUND:    "ACTIVITY_NOT_FOUND",
    PHASE_NOT_FOUND:       "PHASE_NOT_FOUND",
    ITEM_NOT_FOUND:        "ITEM_NOT_FOUND",
    ACTIVITY_FINISHED:     "ACTIVITY_FINISHED",
    ACTIVITY_ARCHIVED:     "ACTIVITY_ARCHIVED",
    ITEM_SUPERSEDED:       "ITEM_SUPERSEDED",
    PHASE_FINISHED:        "PHASE_FINISHED",
    PHASE_STARTED:         "PHASE_STARTED",
    INVALID_CORRECTION:    "INVALID_CORRECTION",
    STRUCTURAL_CHANGE:     "STRUCTURAL_CHANGE",
    INVALID_CONTENT_TYPE:  "INVALID_CONTENT_TYPE",
    RESTART_REQUIRED:      "RESTART_REQUIRED",
    MISSING_CASE_INPUTS:   MISSING_CASE_INPUTS_CODE,
    CONTEXT_ITEMS_REMOVED: "CONTEXT_ITEMS_REMOVED",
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

// `applyToDesign`: true or false, false when missing; undefined when it is
// anything else.
function applyToDesignOf(body) {
    const value = body?.applyToDesign;
    if (value === undefined || value === null) {
        return false;
    }
    return typeof value === "boolean" ? value : undefined;
}

const APPLY_TO_DESIGN_ERROR = "applyToDesign must be a boolean.";

// The status and body of each outcome other than "corrected" and "unchanged"
// (helpers/activity-corrections-helper.js,
// helpers/activity-structural-corrections.js).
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
    // The client may offer the structural correction of the phase's items
    // instead (PUT .../phases/:phase_id/items, #1420).
    case "structural":
        return [422, {
            error:         "The correction changes more than text.",
            code:          CODES.STRUCTURAL_CHANGE,
            changedFields: result.changedFields,
        }];
    // The phase is in progress: the structural correction restarts it, which
    // the request must confirm.
    case "restart_required":
        return [409, {
            error:       "The phase is in progress: the correction restarts it.",
            code:        CODES.RESTART_REQUIRED,
            phaseId:     result.phaseId,
            phaseNumber: result.phaseNumber,
            change:      result.change,
        }];
    // The phase's services require a case input that the case's analyses do
    // not provide (#1220), as at a phase start.
    case "missing_case_inputs":
        return [422, {
            error:       missingCaseInputsProblem(result),
            code:        CODES.MISSING_CASE_INPUTS,
            phaseNumber: result.phaseNumber,
            missing:     result.missing,
        }];
    // Removing the items would empty the list of items the phase's services
    // receive as context, which would then mean every item.
    case "context_items_removed":
        return [422, {
            error: "The correction removes every item the phase's AI services receive as "
                + "context.",
            code:       CODES.CONTEXT_ITEMS_REMOVED,
            serviceIds: result.serviceIds,
            phaseKey:   result.phaseKey,
        }];
    // The restart the correction runs refused, with the restart route's
    // answer (controllers/activities/phase-start.js).
    case "restart_refused":
        return restartRefusal(result.restart);
    default:
        throw new Error(`Unknown correction outcome: ${result.status}`);
    }
}

// The answer of a correction: 200 with the result, without the definition
// it replaced (which only the after-commit hook needs) or the restart's hook
// promise, or a refusal.
function answer(res, result) {
    if (result.status === "corrected" || result.status === "unchanged") {
        const body = { ...result };
        delete body.before;
        delete body.hooks;
        return res.status(200).json(body);
    }
    const [status, body] = refusal(result);
    return res.status(status).json(body);
}

/**
 * Carrying a correction to the library design (epic #1414 decision 4, #1420):
 * every route below takes `applyToDesign: true`. After the correction
 * commits, it is applied to the design the activity was launched from, only
 * when that design has not changed since the launch, apart from earlier
 * carries from this activity (epic #1414 decision 9, #1434: the activity's
 * `design_revision` is still the design's `content_revision`, V60, checked
 * again in the transaction that saves the design); then by phase and item
 * key, only where the design still holds what the activity held before the
 * correction, and the design is saved as
 * `PATCH /designs/:id` saves it, so its analyses regenerate
 * (helpers/design-correction-carry.js). A failure never undoes the
 * correction. The 200 answer then carries `design`:
 *
 *   { applied: [{ phaseKey, itemKey } | { phaseKey, instructions: true }
 *               | { phaseKey, order: true }],
 *     skipped: [{ phaseKey, itemKey | instructions: true | order: true,
 *                 reason: "item-missing"|"item-changed"|"phase-missing"
 *                         |"phase-changed" }] }
 *
 * or `{ error: "design-not-found"|"design-not-editable"|"design-changed"
 *          |"design-save-failed" }`. `design-changed` means the design was
 * edited after the launch, or the activity was launched before V60: nothing
 * is carried, and the teacher corrects the design by hand.
 * A correction that changes nothing answers `{ applied: [], skipped: [] }`.
 * Without `applyToDesign` there is no `design`.
 *
 * @param {Object} [dependencies]
 * @param {{ correctItemInstance: Function, correctSnapshotItem: Function,
 *     correctPhaseInstructions: Function }} [dependencies.corrector]
 *     helpers/activity-corrections-helper.js
 * @param {{ correctPhaseItems: Function }} [dependencies.structuralCorrector]
 *     helpers/activity-structural-corrections.js
 */
export function createCorrectionsRouter({
    corrector = defaultActivityCorrector,
    structuralCorrector = defaultStructuralCorrector,
} = {}) {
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
     * @body {{ definition: Object, reason?: string|null,
     *   applyToDesign?: boolean }} The whole corrected definition; only its
     *   text fields may change (the item type's correction rules in
     *   services/item-types/). `reason` is optional, at most
     *   MAX_CORRECTION_REASON_LENGTH characters. `applyToDesign` carries the
     *   correction to the library design (see createCorrectionsRouter): the
     *   design item's corrected fields change when they still hold the text
     *   the activity had.
     * @returns 200 `{ status: "corrected"|"unchanged", sessionId, phaseId,
     *   phaseNumber, phaseKey, itemInstance: { id, itemKey, revision,
     *   definition }, change: { kind: "text"|"none", changedFields },
     *   design? }` ("unchanged" writes nothing); 400 INVALID_REQUEST; 401;
     *   403 for a role other than P; 404 `{ error: "Session not found." }`
     *   for an unknown session and another teacher's activity (#923), 404
     *   ACTIVITY_NOT_FOUND or ITEM_NOT_FOUND; 409 ACTIVITY_FINISHED,
     *   ACTIVITY_ARCHIVED or ITEM_SUPERSEDED; 422 INVALID_CORRECTION with the
     *   registry's `errors`, or STRUCTURAL_CHANGE with `changedFields`.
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
        const applyToDesign = applyToDesignOf(req.body);
        if (applyToDesign === undefined) {
            return badRequest(res, APPLY_TO_DESIGN_ERROR);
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
                applyToDesign,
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
     *   PHASE_STARTED. Only the activity's owner may do it.
     * @body {{ definition: Object, applyToDesign?: boolean }} The whole
     *   corrected definition. A `reason` is checked as for the item instance
     *   route and not stored. `applyToDesign` as for the item instance route.
     * @returns 200 `{ status: "corrected"|"unchanged", sessionId, phaseId:
     *   null, phaseNumber, phaseKey, item: { key, type, definitionSchema,
     *   definition }, change, design? }`; 400 INVALID_REQUEST; 401; 403; 404
     *   as the item instance route, and PHASE_NOT_FOUND; 409
     *   ACTIVITY_FINISHED, ACTIVITY_ARCHIVED or PHASE_STARTED (with the
     *   phase's `phaseId`); 422 as the item instance route.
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
        const applyToDesign = applyToDesignOf(req.body);
        if (applyToDesign === undefined) {
            return badRequest(res, APPLY_TO_DESIGN_ERROR);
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
                applyToDesign,
            }));
        } catch (error) {
            console.error("Error correcting an item of a phase not started:", error);
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    /**
     * @route PUT /activities/:session_id/phases/:phase_id/items
     * @description Structural correction of a phase's items (epic #1414,
     *   #1420, wave 3 contract 12): items added, removed or reordered, a
     *   scale's points or the justification rules changed, together with any
     *   text. `phase_id` is the snapshot phase's key or the `stages` id of a
     *   phase that started.
     *   - A phase not started yet: only the activity's design snapshot
     *     changes; the phase starts with the corrected items. Then the
     *     students' cached state is dropped and `onItemsCorrected` is sent
     *     with `phaseId: null` and `items: []`.
     *   - The phase in progress: the request must confirm the restart
     *     (`restart: true`); the snapshot is written and the phase restarted
     *     from the corrected items in one transaction
     *     (helpers/phase-restart-helper.js, logged in `phase_restarts` with
     *     `structural_correction` true and `reason`), and it is announced as
     *     `POST .../phases/:phase_id/restart` announces it
     *     (`onPhaseTransition` with `reason: "restart"`, `onPhaseClock`, the
     *     `phase-ended` and `phase-started` hooks), with no
     *     `onItemsCorrected`.
     *   - A finished phase is refused.
     *   Before anything is written, the change is classified
     *   (services/activity-corrections/phase-corrections.js: only the items
     *   may change; the services' context items lose the keys of removed
     *   items), the corrected snapshot validated, and the case inputs its
     *   services require checked, as at a phase start (#1220). Only the
     *   activity's owner may do it.
     * @body {{ items: Object[], restart?: boolean, reason?: string|null,
     *   applyToDesign?: boolean, expectedStartedAt?: string|null }} `items`
     *   is the phase's whole corrected
     *   item list in the snapshot's form (`{ key, type, definitionSchema,
     *   definition }`), with the keys of the items it keeps and new keys (v4
     *   UUIDs) for added ones. `reason`, stored with the restart, is at most
     *   RESTART_REASON_MAX_LENGTH (500) characters. `applyToDesign` carries
     *   the correction to the library design (see createCorrectionsRouter):
     *   changed and removed items where the design item is the activity's
     *   item before the correction, added items and the new order only where
     *   the design phase has the snapshot phase's item keys in its order.
     *   `expectedStartedAt` (#1423), as for the restart route, is the start
     *   of the phase in progress the teacher saw (the clock's `startedAt`):
     *   when given, a restart refuses a phase that started again since
     *   (409 PHASE_RESTARTED with its `startedAt`) and writes nothing. It is
     *   read only when the correction restarts the phase; without it, the
     *   restart is not checked against a start.
     * @returns 200 `{ status: "corrected"|"unchanged", sessionId, phaseId,
     *   phaseNumber, phaseKey, restarted, change: { kind: "text"|"structural"
     *   |"none", changedFields, items: { added, removed, reordered, changed:
     *   [{ key, kind, changedFields }] } }, items, clock?, restart?: { id,
     *   restartedAt, structuralCorrection, supersededInstances,
     *   createdInstances, closedRooms, openedRooms, cancelledJobs },
     *   design? }` (`phaseId` null and no `clock` or `restart` for a phase
     *   not started; "unchanged" writes nothing); 400 INVALID_REQUEST; 401;
     *   403; 404 `{ error: "Session not found." }`, ACTIVITY_NOT_FOUND or
     *   PHASE_NOT_FOUND; 409 ACTIVITY_FINISHED, ACTIVITY_ARCHIVED,
     *   PHASE_FINISHED, or RESTART_REQUIRED (with `phaseId`, `phaseNumber`
     *   and `change`) for the phase in progress without `restart: true`; 422
     *   INVALID_CORRECTION with `errors` (the classifier's refusals, design
     *   validation's errors, or `phase-design-problem`),
     *   MISSING_CASE_INPUTS with `phaseNumber` and `missing`, or
     *   CONTEXT_ITEMS_REMOVED with `serviceIds` and `phaseKey` when the
     *   removed items are all the items the phase's AI services receive as
     *   context (an empty list would mean every item). The restart's own
     *   refusals are answered as the restart route answers them
     *   (restartRefusal(), controllers/activities/phase-start.js): 404
     *   PHASE_NOT_FOUND or ACTIVITY_NOT_FOUND, 409 PHASE_NOT_CURRENT,
     *   ACTIVITY_FINISHED, ACTIVITY_ARCHIVED or PHASE_RESTARTED, 422
     *   INVALID_PHASE_DESIGN.
     */
    router.put("/activities/:session_id/phases/:phase_id/items", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }
        const items = req.body?.items;
        if (!Array.isArray(items)) {
            return badRequest(res, "items must be an array.");
        }
        const restart = req.body?.restart ?? false;
        if (typeof restart !== "boolean") {
            return badRequest(res, "restart must be a boolean.");
        }
        const reason = normalizeRestartReason(req.body?.reason);
        if (reason === undefined) {
            return badRequest(res, "reason must be a string of at most "
                + `${RESTART_REASON_MAX_LENGTH} characters.`);
        }
        const applyToDesign = applyToDesignOf(req.body);
        if (applyToDesign === undefined) {
            return badRequest(res, APPLY_TO_DESIGN_ERROR);
        }
        const expectedStartedAt = expectedStartedAtOf(req.body);
        if (expectedStartedAt === false) {
            return badRequest(res, "expectedStartedAt must be a time or null.");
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
            return answer(res, await structuralCorrector.correctPhaseItems({
                sessionId: owner.sessionId,
                phase,
                teacherId: req.session.uid,
                items,
                restart,
                reason,
                applyToDesign,
                expectedStartedAt,
            }));
        } catch (error) {
            console.error("Error correcting the items of a phase:", error);
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    /**
     * @route PATCH /activities/:session_id/phases/:phase_id/instructions
     * @description Corrects the instructions of the phase in progress or of
     *   a phase not started yet (epic #1414, #1418), in the activity's design
     *   snapshot only. A finished phase is refused. After the commit the
     *   students' cached state is dropped and `onItemsCorrected` is sent with
     *   `items: []` and `instructionsCorrected: true`, so participants see
     *   the instructions change, appear or disappear. `phase_id` is the
     *   `stages` id of a phase that started or the snapshot phase's key.
     *   Only the activity's owner may do it.
     * @body {{ instructions: string, instructionsContentType?: string,
     *   hasInstructions?: boolean, applyToDesign?: boolean }} A missing
     *   content type keeps the phase's; a given one must be one the design
     *   schema accepts (`text/plain` or `text/markdown`). A missing
     *   `hasInstructions` keeps whether the phase has instructions; `false`
     *   turns them off, keeping the text in the snapshot, and `true` turns
     *   them on, which needs a text that is not blank (#1491).
     *   `applyToDesign` carries the correction to the library design (see
     *   createCorrectionsRouter) when the design phase's instructions,
     *   content type and `hasInstructions` are still the activity's.
     * @returns 200 `{ status: "corrected"|"unchanged", sessionId, phaseId,
     *   phaseNumber, phaseKey, instructions, instructionsContentType,
     *   hasInstructions, change: { kind: "text"|"none", changedFields },
     *   design? }` (`phaseId` null for a phase not started); 400
     *   INVALID_REQUEST; 401; 403; 404 `{ error: "Session not found." }`,
     *   ACTIVITY_NOT_FOUND or PHASE_NOT_FOUND; 409 ACTIVITY_FINISHED,
     *   ACTIVITY_ARCHIVED or PHASE_FINISHED; 422 INVALID_CONTENT_TYPE, or
     *   INVALID_CORRECTION with `errors` (`empty-text` at the phase's
     *   `instructions` when they are on with a blank text).
     */
    router.patch("/activities/:session_id/phases/:phase_id/instructions", async (req, res) => {
        if (!requireRole(req, res, "P")) {
            return;
        }
        const instructions = req.body?.instructions;
        if (typeof instructions !== "string") {
            return badRequest(res, "instructions must be a string.");
        }
        const applyToDesign = applyToDesignOf(req.body);
        if (applyToDesign === undefined) {
            return badRequest(res, APPLY_TO_DESIGN_ERROR);
        }
        const hasInstructions = req.body?.hasInstructions;
        if (hasInstructions !== undefined && typeof hasInstructions !== "boolean") {
            return badRequest(res, "hasInstructions must be a boolean.");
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
                hasInstructions,
                applyToDesign,
            }));
        } catch (error) {
            console.error("Error correcting a phase's instructions:", error);
            return res.status(500).json({ error: "Internal server error" });
        }
    });

    return router;
}

export default createCorrectionsRouter();
