import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { getStatusCode } from "../../common/modules/session-status.js";
import { getPhaseExternalServices } from "./designs-helper.js";

/**
 * Verifies where an external service callback that matches no job may publish
 * (#815, "option A").
 *
 * Some callbacks are not answers to a job: Polyadic's proactive interventions
 * (session start, timer ticks, inactivity, window events) carry a fresh
 * correlation id each time. Such a callback is accepted only when the
 * destination its payload names is one the service may reach right now:
 *
 * 1. the adapter names a complete target (`getCallbackTarget`): a session and
 *    a phase, plus a group or a user when its target has those fields. A
 *    target may name them through a chat room, an item instance or a
 *    response instead, which resolveCallbackTargetReferences() reads from
 *    the database (#1376): a Polyadic room names its chat room only;
 * 2. the session's pinned AI service policy version allows the adapter (never
 *    the current version), and a connection exists for production adapters;
 * 3. the session was launched, the phase is its current phase and the
 *    activity is in progress;
 * 4. the phase's design (the activity's snapshot, as for phase hooks)
 *    enables the adapter;
 * 5. the group belongs to that phase, and the user takes part in the session.
 *
 * A destination that fails a check is refused with `409`; a lookup that fails
 * is refused with `503`, so the caller may retry. Either way no handler runs.
 *
 * A callback that matches a job is not verified here: it goes to its job's
 * destination. Its target's references are still read from the database
 * first, so a room, item or response of another session is refused against
 * the job (assertCallbackTargetWithinJob() in the registry).
 */

const IN_PROGRESS = getStatusCode("in_progress");

function positiveId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function refusal(statusCode, message, code) {
    return Object.assign(new Error(message), { statusCode, code });
}

/**
 * Whether a phase state (from the loader below) says the phase is the
 * launched session's current phase and the activity is in progress.
 */
export function isActivePhaseState(state, phaseId) {
    return Boolean(state)
        && state.launched === true
        && Number(state.status) === IN_PROGRESS
        && Number(state.current_stage) === Number(phaseId);
}

async function defaultGetDb() {
    return rpg2.getDBInstance(config.dbconnString);
}

/**
 * Reads the state a callback destination is checked against, in one query.
 * @returns {Promise<object|null>} null when the phase is not one of the
 *          session's phases.
 */
export function createPhaseStateLoader({ getDb = defaultGetDb } = {}) {
    return async function loadCallbackPhaseState({ sessionId, phaseId, groupId, userId }) {
        const db = await getDb();
        const { rows } = await db.query(`
            SELECT s.current_stage,
                   s.status,
                   EXISTS (
                       SELECT 1 FROM activity AS a WHERE a.session = s.id
                   ) AS launched,
                   ($3::integer IS NOT NULL AND EXISTS (
                       SELECT 1 FROM teams AS t
                       WHERE t.id = $3 AND t.stageid = st.id AND t.sesid = s.id
                   )) AS group_exists,
                   ($4::integer IS NOT NULL AND EXISTS (
                       SELECT 1 FROM sesusers AS su
                       WHERE su.sesid = s.id AND su.uid = $4
                   )) AS user_participates
            FROM stages AS st
            INNER JOIN sessions AS s
                ON s.id = st.sesid
            WHERE st.id = $2
              AND s.id = $1;
        `, [sessionId, phaseId, groupId, userId]);
        return rows[0] ?? null;
    };
}

// $1 chat room id. The room's session, phase and group.
export const CALLBACK_CHAT_ROOM_SQL = `
    SELECT id, session_id, phase_id, group_id, closed_at
    FROM chat_rooms
    WHERE id = $1
`;

// $1 item instance id. The item's session and phase.
export const CALLBACK_ITEM_INSTANCE_SQL = `
    SELECT id, session_id, phase_id
    FROM item_instances
    WHERE id = $1
`;

// $1 response id. The response's item instance, author, session and phase.
export const CALLBACK_RESPONSE_SQL = `
    SELECT r.id, r.item_instance_id, r.user_id, ii.session_id, ii.phase_id
    FROM responses AS r
    INNER JOIN item_instances AS ii
        ON ii.id = r.item_instance_id
    WHERE r.id = $1
`;

/**
 * Reads the rows a callback target's references name, one query each.
 * @returns {{ loadChatRoom: Function, loadItemInstance: Function,
 *     loadResponse: Function }} Each resolves to the row, or null.
 */
export function createCallbackReferenceLoader({ getDb = defaultGetDb } = {}) {
    async function one(sql, id) {
        const db = await getDb();
        const { rows } = await db.query(sql, [id]);
        return rows[0] ?? null;
    }
    return Object.freeze({
        loadChatRoom:     id => one(CALLBACK_CHAT_ROOM_SQL, id),
        loadItemInstance: id => one(CALLBACK_ITEM_INSTANCE_SQL, id),
        loadResponse:     id => one(CALLBACK_RESPONSE_SQL, id),
    });
}

// The fields a target's references fill in, and what each reference gives.
const REFERENCE_READERS = Object.freeze([
    {
        field: "chatRoomId",
        what:  "chat room",
        load:  "loadChatRoom",
        fills: row => ({
            sessionId: row.session_id,
            phaseId:   row.phase_id,
            groupId:   row.group_id,
        }),
    },
    {
        field: "responseId",
        what:  "response",
        load:  "loadResponse",
        fills: row => ({
            sessionId:      row.session_id,
            phaseId:        row.phase_id,
            itemInstanceId: row.item_instance_id,
            userId:         row.user_id,
        }),
    },
    {
        field: "itemInstanceId",
        what:  "item instance",
        load:  "loadItemInstance",
        fills: row => ({ sessionId: row.session_id, phaseId: row.phase_id }),
    },
]);

/**
 * Reads, from the database, where a callback target's references point
 * (#1376): the session, phase and group of a chat room, the session and
 * phase of an item instance, and the item instance, author, session and
 * phase of a response. A payload names only what its service received
 * (Polyadic's room name holds the chat room id alone), so the rest comes
 * from the rows, never from the payload.
 *
 * The result is the target with those fields filled in. A field the target
 * names itself must agree with the rows, and the rows with each other: a
 * room, item or response of another session, phase or group is refused.
 * The registry then checks the result against the callback's job, or
 * verifies it as the destination of a callback without a job
 * (resolveCallbackDestination()).
 *
 * @param {Object|null} target - `getCallbackTarget(payload)`, or null.
 * @param {{ serviceId: string, loadReferences?: Object }} options -
 *     `loadReferences` replaces createCallbackReferenceLoader() in tests.
 * @returns {Promise<Object|null>} The target, filled in; `chatRoomClosed` is
 *     true when it names a closed room. Null when `target` is null.
 * @throws {Error} with `statusCode` 409 (an unknown or inconsistent
 *     reference) or 503 (a lookup failed).
 */
export async function resolveCallbackTargetReferences(target, {
    serviceId,
    loadReferences = createCallbackReferenceLoader(),
} = {}) {
    if (!target || typeof target !== "object") {
        return target ?? null;
    }

    const resolved = { ...target };
    for (const reader of REFERENCE_READERS) {
        const id = positiveId(target[reader.field]);
        if (id === null) {
            continue;
        }

        let row;
        try {
            row = await loadReferences[reader.load](id);
        } catch (error) {
            console.error(`[external-services] Could not read the ${reader.what} of a `
                + `${serviceId} callback.`, error);
            throw refusal(503, `The ${reader.what} of the callback could not be read; `
                + "try again later.", "callback_lookup_failed");
        }
        if (!row) {
            throw refusal(409, `Callback for ${serviceId}: it names a ${reader.what} `
                + "that does not exist.", "callback_reference_unknown");
        }

        for (const [field, value] of Object.entries(reader.fills(row))) {
            const fromRow = positiveId(value);
            const named = positiveId(resolved[field]);
            if (named !== null && fromRow !== null && named !== fromRow) {
                throw refusal(409, `Callback for ${serviceId}: its ${reader.what} belongs to `
                    + `another ${field.replace(/Id$/u, "")}.`, "callback_reference_mismatch");
            }
            if (fromRow !== null) {
                resolved[field] = fromRow;
            }
        }
        if (reader.field === "chatRoomId" && row.closed_at != null) {
            resolved.chatRoomClosed = true;
        }
    }
    return resolved;
}

/**
 * The verified destination of a callback that matches no job.
 *
 * @param {object} request
 * @param {object} request.service           The registered catalog entry.
 * @param {object|null} request.target       `getCallbackTarget(payload)` with
 *                                           its references read
 *                                           (resolveCallbackTargetReferences()),
 *                                           or null when the adapter exports none.
 * @param {object} dependencies
 * @param {(version: object) => boolean} dependencies.isAllowedByPolicy
 * @param {{ getSessionPolicyVersionId: Function, getPolicyVersion: Function }}
 *        dependencies.policy                The policy store (errors propagate).
 * @param {() => Promise<boolean>} dependencies.isAiAdditionsConfigured
 * @param {(destination: object) => Promise<object|null>} [dependencies.loadPhaseState]
 * @param {(phaseId: number) => Promise<{ enabledServiceIds: string[] }>}
 *        [dependencies.loadPhaseExternalServices]
 * @returns {Promise<{ sessionId: number, phaseId: number, groupId: number|null,
 *          userId: number|null, chatRoomId: number|null,
 *          itemInstanceId: number|null, responseId: number|null }>}
 * @throws {Error} with `statusCode` 409 (refused) or 503 (a lookup failed).
 */
export async function resolveCallbackDestination({ service, target }, {
    isAllowedByPolicy,
    policy,
    isAiAdditionsConfigured,
    loadPhaseState = createPhaseStateLoader(),
    loadPhaseExternalServices = getPhaseExternalServices,
}) {
    const serviceId = service.id;
    const refuse = (message, code) => refusal(409, `Callback for ${serviceId}: ${message}`, code);
    const unavailable = (what, error) => {
        console.error(`[external-services] Could not read the ${what} of a ${serviceId} callback.`, error);
        return refusal(503, `The ${what} of the callback could not be read; try again later.`,
            "callback_lookup_failed");
    };

    // 1. A complete target.
    const destination = {
        sessionId:      positiveId(target?.sessionId),
        phaseId:        positiveId(target?.phaseId),
        groupId:        positiveId(target?.groupId),
        userId:         positiveId(target?.userId),
        chatRoomId:     positiveId(target?.chatRoomId),
        itemInstanceId: positiveId(target?.itemInstanceId),
        responseId:     positiveId(target?.responseId),
    };
    const incomplete = !target
        || destination.sessionId === null
        || destination.phaseId === null
        || (Object.hasOwn(target, "groupId") && destination.groupId === null)
        || (Object.hasOwn(target, "userId") && destination.userId === null);
    if (incomplete) {
        throw refuse("it matches no job and names no complete destination.", "callback_without_job");
    }
    // A closed room (a phase restart) takes no callback without a job.
    if (target.chatRoomClosed === true) {
        throw refuse("its chat room is closed.", "callback_room_closed");
    }

    // 2. The session's pinned policy version, and the connection.
    let version;
    try {
        const versionId = await policy.getSessionPolicyVersionId(destination.sessionId);
        version = versionId === null ? null : await policy.getPolicyVersion(versionId);
    } catch (error) {
        throw unavailable("session's AI service policy", error);
    }
    if (!version || !isAllowedByPolicy(version)) {
        throw refuse("the destination session's policy does not allow it.", "callback_not_allowed");
    }
    if (service.development !== true) {
        let connected;
        try {
            connected = await isAiAdditionsConfigured();
        } catch (error) {
            throw unavailable("AI Additions connection", error);
        }
        if (connected !== true) {
            throw refusal(503, "The AI Additions connection is not configured.", "not_configured");
        }
    }

    // 3 and 5. The phase is the session's current, active phase; the group
    // and the user belong to it.
    let state;
    try {
        state = await loadPhaseState(destination);
    } catch (error) {
        throw unavailable("phase state", error);
    }
    if (!state || state.launched !== true) {
        throw refuse("the phase is not part of a launched session.", "callback_phase_inactive");
    }
    if (Number(state.status) !== IN_PROGRESS
        || Number(state.current_stage) !== destination.phaseId) {
        throw refuse("the phase is not the session's active phase.", "callback_phase_inactive");
    }
    if (destination.groupId !== null && state.group_exists !== true) {
        throw refuse("the group does not belong to that phase.", "callback_group_unknown");
    }
    if (destination.userId !== null && state.user_participates !== true) {
        throw refuse("the user does not take part in that session.", "callback_user_unknown");
    }

    // 4. The phase's design enables the adapter.
    let phaseServices;
    try {
        phaseServices = await loadPhaseExternalServices(destination.phaseId);
    } catch (error) {
        throw unavailable("phase design", error);
    }
    if (!phaseServices?.enabledServiceIds?.includes(serviceId)) {
        throw refuse("the phase's design does not enable it.", "callback_not_enabled");
    }

    return Object.freeze(destination);
}
