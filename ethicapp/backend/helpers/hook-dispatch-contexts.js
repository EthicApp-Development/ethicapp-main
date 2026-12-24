import {
    buildActivityFinishedContext,
    buildChatMessageReceivedContext,
    buildPhaseClockChangedContext,
    buildPhaseTransitionContext,
    buildStudentResponseSubmittedContext,
    PHASE_TRANSITION_HOOKS,
    PHASE_TRANSITION_REASON,
    resolveContextItemKeys,
} from "../external-services/hook-contexts.js";
import { designPhaseByNumber, getActivityDesignByPhaseId } from "./activity-design.js";

// The v2 hook contexts the running code dispatches (epic #1364, #1376): what
// the pure builders of external-services/hook-contexts.js need that the
// caller does not hold, read here. A phase is named by its `stages` row,
// whose number maps to `snapshot.phases[number - 1]` in the activity's
// design snapshot (helpers/activity-design.js); that phase gives its `key`
// and the `contextItemKeys` of the room-related hooks. No column stores a
// phase key.
//
// Every function rejects with a TypeError when a context cannot be built:
// an unknown phase, a session without an activity, a phase the design has
// no entry for, or a design phase without a key. The dispatch logs it and
// dispatches nothing, but for the hooks that close room jobs
// (helpers/external-service-dispatch.js).

/** The phase hooks whose context phaseHookContext() builds from ids. */
export const PHASE_HOOKS = Object.freeze([...PHASE_TRANSITION_HOOKS, "phase-clock-changed"]);

/**
 * The session and phase of a `stages` row as the builders take them, and its
 * phase in the activity's design snapshot.
 *
 * @param {number|string} phaseId
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.locatePhase] - getActivityDesignByPhaseId()
 *     by default.
 * @returns {Promise<{ session: { id: number }, phase: { id: number,
 *     number: number, key: string|undefined }, designPhase: Object }>}
 * @throws {TypeError} When the phase, its activity or its design phase
 *     cannot be found.
 */
export async function loadHookPhase(phaseId, { locatePhase = getActivityDesignByPhaseId } = {}) {
    const located = await locatePhase(phaseId);
    if (!located) {
        throw new TypeError(`A hook context names phase ${phaseId}, which does not exist.`);
    }
    const designPhase = designPhaseByNumber(located.design, located.number);
    if (!designPhase) {
        throw new TypeError(`The activity of phase ${phaseId} has no design phase `
            + `numbered ${located.number}.`);
    }
    return {
        session: { id: located.sessionId },
        phase:   { id: Number(phaseId), number: located.number, key: designPhase.key },
        designPhase,
    };
}

function phaseIdOrNull(value) {
    return value === null || value === undefined ? null : { id: value };
}

/**
 * The context of a phase hook (PHASE_HOOKS) about phase `phaseId`: the
 * started phase for `phase-started` and `activity-started`, the ended one for
 * `phase-ended`, the phase whose deadline moved for `phase-clock-changed`.
 *
 * `reason` says why a phase transition happens (PHASE_TRANSITION_REASON of
 * external-services/hook-contexts.js, epic #1414): `start` by default, and
 * `restart` for a phase restart, whose ids name the restarted phase as
 * `phaseId`, `startedPhaseId` and `endedPhaseId`. `phase-clock-changed`
 * carries none.
 *
 * @param {string} hookName
 * @param {{ phaseId: number, startedPhaseId?: number|null,
 *     endedPhaseId?: number|null, reason?: string }} ids
 * @param {Object} [dependencies] - As loadHookPhase()'s.
 * @returns {Promise<Readonly<Object>>}
 */
export async function phaseHookContext(hookName, {
    phaseId, startedPhaseId = null, endedPhaseId = null, reason = PHASE_TRANSITION_REASON.START,
}, dependencies = {}) {
    if (!PHASE_HOOKS.includes(hookName)) {
        throw new TypeError(`${hookName} is not a phase hook.`);
    }
    const { session, phase, designPhase } = await loadHookPhase(phaseId, dependencies);
    if (hookName === "phase-clock-changed") {
        return buildPhaseClockChangedContext({ session, phase });
    }
    return buildPhaseTransitionContext(hookName, {
        session,
        phase,
        startedPhase:    phaseIdOrNull(startedPhaseId),
        endedPhase:      phaseIdOrNull(endedPhaseId),
        contextItemKeys: resolveContextItemKeys(designPhase),
        reason:          reason ?? PHASE_TRANSITION_REASON.START,
    });
}

/**
 * The context of `activity-finished`. `endedPhaseId` is the phase that was
 * active when the activity finished, or null when none had started.
 *
 * @param {{ sessionId: number, endedPhaseId?: number|null }} ids
 * @param {Object} [dependencies] - As loadHookPhase()'s.
 * @returns {Promise<Readonly<Object>>}
 */
export async function activityFinishedContext(
    { sessionId, endedPhaseId = null },
    dependencies = {}
) {
    if (endedPhaseId === null || endedPhaseId === undefined) {
        return buildActivityFinishedContext({ session: { id: sessionId }, endedPhase: null });
    }
    const { session, phase } = await loadHookPhase(endedPhaseId, dependencies);
    if (Number(session.id) !== Number(sessionId)) {
        throw new TypeError(`Phase ${endedPhaseId} does not belong to session ${sessionId}.`);
    }
    return buildActivityFinishedContext({ session, endedPhase: phase });
}

/**
 * The context of `student-response-submitted` for a stored response.
 *
 * @param {Object} args
 * @param {number} args.phaseId - The phase the response went to.
 * @param {{ id: number, phaseId: number, itemKey: string, itemType: string }} args.itemInstance
 *     The item instance answered (helpers/student-response-policy.js).
 * @param {Object} args.response - storedResponse() (helpers/response-store.js),
 *     whose `itemRevision` becomes the context's (#1431).
 * @param {Object} [dependencies] - As loadHookPhase()'s.
 * @returns {Promise<Readonly<Object>>}
 */
export async function studentResponseHookContext(
    { phaseId, itemInstance, response },
    dependencies = {}
) {
    const { session, phase } = await loadHookPhase(phaseId, dependencies);
    return buildStudentResponseSubmittedContext({
        session,
        phase,
        itemInstance: {
            id:        itemInstance.id,
            phase_id:  itemInstance.phaseId,
            item_key:  itemInstance.itemKey,
            item_type: itemInstance.itemType,
        },
        response: {
            id:               response.id,
            item_instance_id: response.itemInstanceId,
            user_id:          response.userId,
            group_id:         response.groupId ?? null,
            response_schema:  response.responseSchema,
            body:             response.body,
            iteration:        response.iteration,
            item_revision:    response.itemRevision,
        },
    });
}

/**
 * The context of `chat-message-received` for a participant's or teacher's
 * saved message. An agent's message dispatches no hook (the builder requires
 * a `user_id`).
 *
 * @param {Object} args
 * @param {{ chatRoomId: number, sessionId: number, phaseId: number,
 *     groupId: number }} args.room - The room the message was saved in.
 * @param {Object} args.message - The saved `chat_messages` row.
 * @param {Object} [dependencies] - As loadHookPhase()'s.
 * @returns {Promise<Readonly<Object>>}
 */
export async function chatMessageHookContext({ room, message }, dependencies = {}) {
    const { session, phase, designPhase } = await loadHookPhase(room.phaseId, dependencies);
    return buildChatMessageReceivedContext({
        session,
        phase,
        room: {
            id:         room.chatRoomId,
            session_id: room.sessionId,
            phase_id:   room.phaseId,
            group_id:   room.groupId,
        },
        message,
        contextItemKeys: resolveContextItemKeys(designPhase),
    });
}
