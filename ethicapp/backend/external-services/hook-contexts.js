// Hook contexts v2 (epic #1364, #1367; roadmap #1294, "AI Additions
// contracts"): the contexts EthicApp hands to adapters for the activity hooks
// of the generic item, response and chat model. Every builder here is pure:
// it takes the rows and domain objects the caller already read and returns
// the context, with `contextVersion: 2` and the ids of the new tables.
//
// A v2 context never carries `questionId` (no alias survives the cutover) or
// `designType` (a phase holds items of any type; the item says its own).
//
// The builders leave out what the dispatch adds afterwards, listed in
// DISPATCH_CONTEXT_FIELDS: `serviceId`, `jobId`, `correlationId`,
// `enabledServiceIds`, `serviceConfiguration` and `locale`. EXTERNAL.md,
// "Hook contexts v2", documents every field.
//
// The running code builds every activity hook's context with these builders
// (#1376): helpers/hook-dispatch-contexts.js reads what they need.

import {
    COMPOSING_KINDS,
    COMPOSING_SERVICE_TTL_MAX_SECONDS,
    COMPOSING_SERVICE_TTL_SECONDS,
    isComposingKind,
} from "../helpers/composing-signal.js";

/** The `contextVersion` of every context built here. */
export const HOOK_CONTEXT_VERSION = 2;

/**
 * What a response or chat hook processed, as `source: { kind, id }`. The
 * kinds are the ones external service jobs record (`JOB_SOURCE_KIND` in
 * services/external-service-jobs.service.js); in v2 the id is a `responses`
 * or a `chat_messages` row.
 */
export const HOOK_SOURCE_KIND = Object.freeze({
    RESPONSE:     "response",
    CHAT_MESSAGE: "chat_message",
});

/**
 * Fields the dispatch adds to a context after its builder returns it, so no
 * builder sets them: the registry adds `serviceId`, `jobId`,
 * `correlationId`, `enabledServiceIds` and `serviceConfiguration` for each
 * service (an ephemeral or collecting hook gets only `serviceId`), and the
 * phase hook dispatch adds the activity's `locale`.
 */
export const DISPATCH_CONTEXT_FIELDS = Object.freeze([
    "serviceId",
    "jobId",
    "correlationId",
    "enabledServiceIds",
    "serviceConfiguration",
    "locale",
]);

/** The hooks whose context buildPhaseTransitionContext() builds. */
export const PHASE_TRANSITION_HOOKS = Object.freeze([
    "phase-started",
    "phase-ended",
    "activity-started",
]);

/**
 * Why a phase transition happens, the `reason` of a phase transition context
 * (epic #1414, wave 2 contract 1): `start` for every ordinary start, by the
 * teacher or by a deadline, and `restart` for a phase restart, which
 * dispatches `phase-ended` and then `phase-started` for the same phase.
 */
export const PHASE_TRANSITION_REASON = Object.freeze({
    START:   "start",
    RESTART: "restart",
});

const PHASE_TRANSITION_REASONS = Object.freeze(Object.values(PHASE_TRANSITION_REASON));

// Keys of v2 designs: lower-case UUIDs v4 (canonical-schemas/design/).
const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
// An item type id, such as `semantic-differential` (canonical-schemas/items/).
const ITEM_TYPE_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
// A response schema, `<type>-response/v<n>`, as V56 checks it.
const RESPONSE_SCHEMA_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-response\/v[1-9][0-9]*$/u;

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

// node-postgres returns bigint columns as strings, so an id may be either.
function positiveId(value, field) {
    const id = typeof value === "string" && /^[0-9]+$/u.test(value) ? Number(value) : value;
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw new TypeError(`A hook context needs a positive integer ${field}.`);
    }
    return id;
}

function optionalPositiveId(value, field) {
    return value === null || value === undefined ? null : positiveId(value, field);
}

function designKey(value, field) {
    if (typeof value !== "string" || !KEY_PATTERN.test(value)) {
        throw new TypeError(`A hook context needs ${field} as a lower-case UUID v4.`);
    }
    return value;
}

function matching(pattern, value, field) {
    if (typeof value !== "string" || !pattern.test(value)) {
        throw new TypeError(`A hook context has an invalid ${field}.`);
    }
    return value;
}

function objectArgument(value, name) {
    if (!isPlainObject(value)) {
        throw new TypeError(`A hook context needs ${name} as an object.`);
    }
    return value;
}

function sameId(actual, expected, message) {
    if (actual !== expected) {
        throw new TypeError(message);
    }
}

// `{ sessionId, phaseId, phaseKey, phaseNumber }`: where the hook happens.
// `phase` is a `stages` row's id and number with the key of its phase in the
// activity's design snapshot.
function phaseReference(session, phase) {
    objectArgument(session, "session");
    objectArgument(phase, "phase");
    const phaseNumber = phase.number;
    if (!Number.isSafeInteger(phaseNumber) || phaseNumber < 1) {
        throw new TypeError("A hook context needs a positive integer phaseNumber.");
    }
    return {
        sessionId: positiveId(session.id, "sessionId"),
        phaseId:   positiveId(phase.id, "phaseId"),
        phaseKey:  designKey(phase.key, "phaseKey"),
        phaseNumber,
    };
}

function itemKeyList(value) {
    if (!Array.isArray(value)) {
        throw new TypeError("A hook context needs contextItemKeys as a list of item keys.");
    }
    const keys = value.map(key => designKey(key, "every contextItemKeys entry"));
    if (new Set(keys).size !== keys.length) {
        throw new TypeError("A hook context lists an item key more than once in contextItemKeys.");
    }
    return Object.freeze(keys);
}

/**
 * The items a phase's AI services receive as context (roadmap decision 6):
 * the phase's `externalServices.contextItemKeys` in the design snapshot, or
 * every item of the phase, in design order, when it names none.
 *
 * @param {Object} designPhase - A phase of an `ethicapp-design/v2` document.
 * @returns {string[]} Item keys.
 */
export function resolveContextItemKeys(designPhase) {
    objectArgument(designPhase, "designPhase");
    const chosen = designPhase.externalServices?.contextItemKeys;
    if (Array.isArray(chosen) && chosen.length > 0) {
        return [...chosen];
    }
    const items = Array.isArray(designPhase.items) ? designPhase.items : [];
    return items.map(item => item?.key).filter(key => typeof key === "string");
}

/**
 * The context of `student-response-submitted`.
 *
 * @param {Object} args
 * @param {{ id }} args.session - The `sessions` row.
 * @param {{ id, number, key }} args.phase - The `stages` row's id and number,
 *     and the phase's key in the design snapshot.
 * @param {Object} args.itemInstance - The `item_instances` row answered:
 *     `id`, `phase_id`, `item_key`, `item_type`.
 * @param {Object} args.response - The stored `responses` row: `id`,
 *     `item_instance_id`, `user_id`, `group_id`, `response_schema`, `body`,
 *     `iteration` (from 1), `item_revision` (from 1, the revision of the
 *     item the participant answered, #1431).
 * @returns {Readonly<Object>} `{ contextVersion, sessionId, phaseId,
 *     phaseKey, phaseNumber, groupId, userId, responseId, itemInstanceId,
 *     itemRevision, itemKey, itemType, responseSchema, body, iteration,
 *     source }`.
 * @throws {TypeError} When a field is missing or invalid, or the rows do not
 *     belong together.
 */
export function buildStudentResponseSubmittedContext({ session, phase, itemInstance, response }) {
    const reference = phaseReference(session, phase);
    objectArgument(itemInstance, "itemInstance");
    objectArgument(response, "response");

    const itemInstanceId = positiveId(itemInstance.id, "itemInstanceId");
    sameId(positiveId(itemInstance.phase_id, "itemInstance.phase_id"), reference.phaseId,
        "A hook context's item instance belongs to another phase.");
    sameId(positiveId(response.item_instance_id, "response.item_instance_id"), itemInstanceId,
        "A hook context's response answers another item instance.");

    const responseId = positiveId(response.id, "responseId");
    // Iterations count submissions from 1 (V56, responses_iteration_check).
    if (!Number.isSafeInteger(response.iteration) || response.iteration < 1) {
        throw new TypeError("A hook context needs a positive integer iteration.");
    }
    // The revision of the item answered counts from 1 (V56,
    // responses.item_revision) and rises with each text correction (epic
    // #1414). The field is additive within contextVersion 2 (#1431).
    if (!Number.isSafeInteger(response.item_revision) || response.item_revision < 1) {
        throw new TypeError("A hook context needs a positive integer itemRevision.");
    }
    if (!isPlainObject(response.body)) {
        throw new TypeError("A hook context needs the response body as an object.");
    }
    const responseSchema = matching(RESPONSE_SCHEMA_PATTERN, response.response_schema,
        "responseSchema");

    return Object.freeze({
        contextVersion: HOOK_CONTEXT_VERSION,
        ...reference,
        groupId:        optionalPositiveId(response.group_id, "groupId"),
        userId:         positiveId(response.user_id, "userId"),
        responseId,
        itemInstanceId,
        itemRevision:   response.item_revision,
        itemKey:        designKey(itemInstance.item_key, "itemKey"),
        itemType:       matching(ITEM_TYPE_PATTERN, itemInstance.item_type, "itemType"),
        responseSchema,
        body:           structuredClone(response.body),
        iteration:      response.iteration,
        source:         Object.freeze({ kind: HOOK_SOURCE_KIND.RESPONSE, id: responseId }),
    });
}

/**
 * The context of `chat-message-received`.
 *
 * @param {Object} args
 * @param {{ id }} args.session
 * @param {{ id, number, key }} args.phase
 * @param {Object} args.room - The `chat_rooms` row: `id`, `session_id`,
 *     `phase_id`, `group_id`.
 * @param {Object} args.message - The saved `chat_messages` row: `id`,
 *     `chat_room_id`, `user_id`, `parent_id`, `item_instance_id`, `content`.
 * @param {string[]} args.contextItemKeys - The items the phase's services
 *     receive as context (resolveContextItemKeys()).
 * @returns {Readonly<Object>} `{ contextVersion, sessionId, phaseId,
 *     phaseKey, phaseNumber, groupId, chatRoomId, chatMessageId, userId,
 *     parentId, itemInstanceId, content, contextItemKeys, source }`.
 * @throws {TypeError} When a field is missing or invalid, or the rows do not
 *     belong together.
 */
export function buildChatMessageReceivedContext({
    session, phase, room, message, contextItemKeys,
}) {
    const reference = phaseReference(session, phase);
    const { chatRoomId, groupId } = roomOf(room, reference);
    objectArgument(message, "message");

    sameId(positiveId(message.chat_room_id, "message.chat_room_id"), chatRoomId,
        "A hook context's chat message belongs to another room.");
    const chatMessageId = positiveId(message.id, "chatMessageId");
    if (typeof message.content !== "string") {
        throw new TypeError("A hook context needs the message content as a string.");
    }

    return Object.freeze({
        contextVersion:  HOOK_CONTEXT_VERSION,
        ...reference,
        groupId,
        chatRoomId,
        chatMessageId,
        userId:          positiveId(message.user_id, "userId"),
        parentId:        optionalPositiveId(message.parent_id, "parentId"),
        itemInstanceId:  optionalPositiveId(message.item_instance_id, "itemInstanceId"),
        content:         message.content,
        contextItemKeys: itemKeyList(contextItemKeys),
        source:          Object.freeze({ kind: HOOK_SOURCE_KIND.CHAT_MESSAGE, id: chatMessageId }),
    });
}

// The room's id and group, checked against the session and phase.
function roomOf(room, { sessionId, phaseId }) {
    objectArgument(room, "room");
    sameId(positiveId(room.session_id, "room.session_id"), sessionId,
        "A hook context's chat room belongs to another session.");
    sameId(positiveId(room.phase_id, "room.phase_id"), phaseId,
        "A hook context's chat room belongs to another phase.");
    return {
        chatRoomId: positiveId(room.id, "chatRoomId"),
        groupId:    positiveId(room.group_id, "groupId"),
    };
}

/**
 * The context of `participant-activity`, the composing signal's ephemeral
 * hook. Like the v1 context it carries no text, key or length; the room
 * replaces the question.
 *
 * @param {Object} args
 * @param {{ id }} args.session
 * @param {Object} args.room - The `chat_rooms` row the participant writes in.
 * @param {number} args.userId - The participant who writes.
 * @param {"composing"|"stopped"} args.kind
 * @param {Date|number|string} args.receivedAt - The server's receipt time.
 * @param {number} [args.ttlSeconds=30] - An integer from 1 to 120.
 * @returns {Readonly<Object>} `{ contextVersion, kind, sessionId, phaseId,
 *     groupId, chatRoomId, userId, receivedAt, ttlSeconds }`, with
 *     `receivedAt` as ISO 8601.
 * @throws {TypeError} When a field is missing or invalid.
 */
export function buildParticipantActivityContext({
    session, room, userId, kind, receivedAt, ttlSeconds = COMPOSING_SERVICE_TTL_SECONDS,
}) {
    objectArgument(session, "session");
    objectArgument(room, "room");
    if (!isComposingKind(kind)) {
        throw new TypeError(`A hook context needs a kind among ${COMPOSING_KINDS.join(", ")}.`);
    }
    const sessionId = positiveId(session.id, "sessionId");
    const phaseId = positiveId(room.phase_id, "room.phase_id");
    const { chatRoomId, groupId } = roomOf(room, { sessionId, phaseId });

    const time = receivedAt instanceof Date || typeof receivedAt === "number"
        || typeof receivedAt === "string"
        ? new Date(receivedAt)
        : null;
    if (time === null || !Number.isFinite(time.getTime())) {
        throw new TypeError("A hook context needs the time the signal was received.");
    }
    if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1
        || ttlSeconds > COMPOSING_SERVICE_TTL_MAX_SECONDS) {
        throw new TypeError(
            `A hook context needs ttlSeconds from 1 to ${COMPOSING_SERVICE_TTL_MAX_SECONDS}.`
        );
    }

    return Object.freeze({
        contextVersion: HOOK_CONTEXT_VERSION,
        kind,
        sessionId,
        phaseId,
        groupId,
        chatRoomId,
        userId:         positiveId(userId, "userId"),
        receivedAt:     time.toISOString(),
        ttlSeconds,
    });
}

/**
 * The context of `report-building`. The responses report is built per item
 * type (roadmap decision on reports), so it names its `itemType`; the chat
 * transcript covers every room and names none.
 *
 * @param {Object} args
 * @param {{ id }} args.session
 * @param {string} args.reportType - `responses` or `chat_transcript`.
 * @param {string|null} args.itemType - Required for `responses`, null
 *     otherwise.
 * @param {Object[]} args.rows - The report's rows, keyed by response or
 *     chat message id.
 * @returns {Readonly<Object>} `{ contextVersion, reportType, sessionId,
 *     itemType, rows }`.
 * @throws {TypeError} When a field is missing or invalid.
 */
export function buildReportBuildingContext({ session, reportType, itemType = null, rows }) {
    objectArgument(session, "session");
    if (typeof reportType !== "string" || reportType.trim() === "") {
        throw new TypeError("A hook context needs a reportType.");
    }
    if (reportType === "responses") {
        matching(ITEM_TYPE_PATTERN, itemType, "itemType");
    } else if (itemType !== null) {
        throw new TypeError(`A ${reportType} report context names no itemType.`);
    }
    if (!Array.isArray(rows)) {
        throw new TypeError("A hook context needs the report's rows.");
    }

    return Object.freeze({
        contextVersion: HOOK_CONTEXT_VERSION,
        reportType,
        sessionId:      positiveId(session.id, "sessionId"),
        itemType,
        rows:           [...rows],
    });
}

/**
 * The context of `phase-started`, `phase-ended` and `activity-started`.
 * `phase` is the phase the hook is about: the started phase for
 * `phase-started` and `activity-started`, the ended one for `phase-ended`.
 *
 * A restart (`reason: "restart"`, epic #1414) ends and starts the same
 * phase: its `phase-ended` and `phase-started` contexts name `phase` as both
 * `startedPhase` and `endedPhase`. `activity-started` is never a restart.
 *
 * @param {string} hookName - One of PHASE_TRANSITION_HOOKS.
 * @param {Object} args
 * @param {{ id }} args.session
 * @param {{ id, number, key }} args.phase
 * @param {{ id }|null} args.startedPhase - The phase that starts, or null.
 * @param {{ id }|null} args.endedPhase - The phase that ends, or null.
 * @param {string[]} args.contextItemKeys - The context items of `phase`.
 * @param {string} [args.reason="start"] - A PHASE_TRANSITION_REASON value.
 * @returns {Readonly<Object>} `{ contextVersion, sessionId, phaseId,
 *     phaseKey, phaseNumber, startedPhaseId, endedPhaseId, reason,
 *     contextItemKeys }`.
 * @throws {TypeError} For another hook, an invalid field, a `phase` that is
 *     not the one the hook is about, or a restart that does not end and
 *     start `phase`.
 */
export function buildPhaseTransitionContext(hookName, {
    session, phase, startedPhase = null, endedPhase = null, contextItemKeys,
    reason = PHASE_TRANSITION_REASON.START,
}) {
    if (!PHASE_TRANSITION_HOOKS.includes(hookName)) {
        throw new TypeError(`${hookName} is not a phase transition hook.`);
    }
    if (!PHASE_TRANSITION_REASONS.includes(reason)) {
        throw new TypeError(
            `A hook context needs a reason among ${PHASE_TRANSITION_REASONS.join(", ")}.`
        );
    }
    const reference = phaseReference(session, phase);
    const startedPhaseId = startedPhase === null
        ? null
        : positiveId(startedPhase?.id, "startedPhaseId");
    const endedPhaseId = endedPhase === null ? null : positiveId(endedPhase?.id, "endedPhaseId");

    const subjectId = hookName === "phase-ended" ? endedPhaseId : startedPhaseId;
    sameId(subjectId, reference.phaseId,
        `A ${hookName} context's phase is not the phase it is about.`);
    if (reason === PHASE_TRANSITION_REASON.RESTART) {
        if (hookName === "activity-started") {
            throw new TypeError("An activity-started context is never a restart.");
        }
        sameId(startedPhaseId, endedPhaseId,
            `A restart's ${hookName} context ends and starts the same phase.`);
    }

    return Object.freeze({
        contextVersion:  HOOK_CONTEXT_VERSION,
        ...reference,
        startedPhaseId,
        endedPhaseId,
        reason,
        contextItemKeys: itemKeyList(contextItemKeys),
    });
}

/**
 * The context of `phase-clock-changed`.
 *
 * @param {Object} args
 * @param {{ id }} args.session
 * @param {{ id, number, key }} args.phase - The phase whose deadline moved.
 * @returns {Readonly<Object>} `{ contextVersion, sessionId, phaseId,
 *     phaseKey, phaseNumber }`.
 */
export function buildPhaseClockChangedContext({ session, phase }) {
    return Object.freeze({
        contextVersion: HOOK_CONTEXT_VERSION,
        ...phaseReference(session, phase),
    });
}

/**
 * The context of `activity-finished`. `endedPhase` is the phase that was
 * active when the activity finished, or null when none had started; the
 * phase fields are then null.
 *
 * @param {Object} args
 * @param {{ id }} args.session
 * @param {{ id, number, key }|null} args.endedPhase
 * @returns {Readonly<Object>} `{ contextVersion, sessionId, phaseId,
 *     phaseKey, phaseNumber, startedPhaseId, endedPhaseId }`, with
 *     `startedPhaseId` always null.
 */
export function buildActivityFinishedContext({ session, endedPhase = null }) {
    if (endedPhase === null) {
        objectArgument(session, "session");
        return Object.freeze({
            contextVersion: HOOK_CONTEXT_VERSION,
            sessionId:      positiveId(session.id, "sessionId"),
            phaseId:        null,
            phaseKey:       null,
            phaseNumber:    null,
            startedPhaseId: null,
            endedPhaseId:   null,
        });
    }

    const reference = phaseReference(session, endedPhase);
    return Object.freeze({
        contextVersion: HOOK_CONTEXT_VERSION,
        ...reference,
        startedPhaseId: null,
        endedPhaseId:   reference.phaseId,
    });
}
