import { getNameByCode } from "../../../common/modules/session-status.js";
import { designTitleOf } from "../../helpers/teacher-activity-list.js";

/**
 * The activity document of a takeout package, `ethicapp-activity-export/v1`
 * (canonical-schemas/takeout/ethicapp-activity-export-v1.schema.json), built
 * from the rows of activity-queries.js (#1301, epic #1296). Pure functions:
 * no database, no file, no call to a service.
 *
 * Values are mapped defensively, so that the document validates whatever
 * the legacy columns hold: a local id that is not a positive integer becomes
 * null, an unknown enum value becomes null, and an invalid time becomes null.
 */

export const ACTIVITY_EXPORT_SCHEMA_VERSION = "ethicapp-activity-export/v1";
export const ACTIVITY_EXPORT_KIND = "ethicapp_activity_export";

export const DESIGN_TYPE = Object.freeze({
    SEMANTIC_DIFFERENTIAL: "semantic_differential",
    RANKING:               "ranking",
});

// sessions.type, written when the teacher creates the session: "T" for a
// semantic differential (frontend activity-catalog.service.js), "R" for a
// ranking; "J" is the semantic differential's identifier in
// common/modules/design-types.js. Used only when the design gives no type.
const SESSION_TYPE_DESIGN_TYPES = Object.freeze({
    T: DESIGN_TYPE.SEMANTIC_DIFFERENTIAL,
    J: DESIGN_TYPE.SEMANTIC_DIFFERENTIAL,
    R: DESIGN_TYPE.RANKING,
});

const TIME_MODES = new Set(["none", "soft", "hard"]);
const START_TRIGGERS = new Set(["teacher", "deadline"]);
const TEXT_CONTENT_TYPES = new Set(["text/plain", "text/markdown"]);
const RESULT_STATUSES = new Set([
    "callback-received", "completed", "failed", "unknown-correlation",
]);
const SOURCE_KINDS = new Set(["response", "chat_message"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * A database id as a positive safe integer, or null. bigint columns arrive
 * as strings.
 * @param {unknown} value
 * @returns {number|null}
 */
export function toLocalId(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * A stored time (a Date, or a string PostgreSQL or a fake gives) as an ISO
 * 8601 instant, or null when it is missing or invalid.
 * @param {unknown} value
 * @returns {string|null}
 */
export function toIsoDateTime(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function toUuid(value) {
    const text = typeof value === "string" ? value.toLowerCase() : "";
    return UUID_PATTERN.test(text) ? text : null;
}

function toText(value) {
    return typeof value === "string" ? value : null;
}

function toInteger(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : null;
}

function toBoolean(value) {
    return typeof value === "boolean" ? value : null;
}

function oneOf(allowed, value) {
    return allowed.has(value) ? value : null;
}

/**
 * The design type of a session row: the design document's `type`, else the
 * session's own type. Null when neither names a supported type.
 * @param {{ design_type?: unknown, session_type?: unknown }} sessionRow
 * @returns {string|null}
 */
export function designTypeOf(sessionRow) {
    if (Object.values(DESIGN_TYPE).includes(sessionRow?.design_type)) {
        return sessionRow.design_type;
    }
    const sessionType = typeof sessionRow?.session_type === "string"
        ? sessionRow.session_type.trim().toUpperCase()
        : "";
    return SESSION_TYPE_DESIGN_TYPES[sessionType] ?? null;
}

function mapSession(row) {
    return {
        id:                toLocalId(row.id),
        name:              typeof row.name === "string" ? row.name : "",
        description:       toText(row.description),
        status:            getNameByCode(toInteger(row.status)),
        createdAt:         toIsoDateTime(row.created_at),
        timeMode:          TIME_MODES.has(row.time_mode) ? row.time_mode : "none",
        aiServicesEnabled: row.ai_services_enabled !== false,
        archived:          row.archived === true,
        currentPhaseId:    toLocalId(row.current_stage),
    };
}

function mapDesign(row, designType) {
    return {
        designUuid: toUuid(row.design_uuid),
        designType,
        title:      designTitleOf(row),
    };
}

function mapParticipant(row) {
    return {
        id:              toLocalId(row.id),
        name:            typeof row.name === "string" ? row.name : "",
        gender:          typeof row.sex === "string" && row.sex.length <= 1 ? row.sex : null,
        pseudonymNumber: toLocalId(row.pseudonym_number),
        anonymized:      row.anonymized === true,
    };
}

function mapSemanticDifferentialItem(row) {
    return {
        id:                        toLocalId(row.id),
        number:                    toInteger(row.orden) ?? 0,
        text:                      toText(row.title),
        textContentType:           oneOf(TEXT_CONTENT_TYPES, row.title_content_type),
        leftPole:                  typeof row.tleft === "string" ? row.tleft : "",
        rightPole:                 typeof row.tright === "string" ? row.tright : "",
        scaleSize:                 toInteger(row.num),
        justificationRequired:     toBoolean(row.justify),
        minimumJustificationWords: toInteger(row.word_count),
    };
}

function mapRankingItem(row) {
    return {
        id:                        toLocalId(row.id),
        name:                      typeof row.name === "string" ? row.name : "",
        orderJustified:            row.jorder === true,
        justified:                 toBoolean(row.justified),
        minimumJustificationWords: toInteger(row.word_count),
    };
}

const ITEM_MAPPERS = Object.freeze({
    [DESIGN_TYPE.SEMANTIC_DIFFERENTIAL]: mapSemanticDifferentialItem,
    [DESIGN_TYPE.RANKING]:               mapRankingItem,
});

function anonymousLetterOf(value) {
    const letter = typeof value === "string" ? value.trim() : "";
    return letter.length === 1 ? letter : null;
}

// GROUPS_SQL rows (one per group and member) as groups with their members.
function mapGroups(rows) {
    const groups = new Map();
    for (const row of rows) {
        const id = toLocalId(row.id);
        if (id === null) {
            continue;
        }
        if (!groups.has(id)) {
            groups.set(id, { id, leaderId: toLocalId(row.leader), members: [] });
        }
        const participantId = toLocalId(row.member_id);
        if (participantId !== null) {
            groups.get(id).members.push({
                participantId,
                anonymousLetter: anonymousLetterOf(row.anon_mask),
            });
        }
    }
    return [...groups.values()];
}

function mapPhase(row, { items, groups }, designType) {
    return {
        id:              toLocalId(row.id),
        number:          toInteger(row.number) ?? 0,
        mode:            typeof row.type === "string" ? row.type : "",
        anonymous:       toBoolean(row.anon),
        chat:            toBoolean(row.chat),
        previousAnswers: toText(row.prev_ans),
        instructions:    toText(row.question),
        grouping:        toText(row.grouping),
        clock:           {
            startedAt:       toIsoDateTime(row.started_at),
            startTrigger:    oneOf(START_TRIGGERS, row.start_trigger),
            durationSeconds: toLocalId(row.duration_seconds),
            endsAt:          toIsoDateTime(row.ends_at),
        },
        items:  items.map(ITEM_MAPPERS[designType]),
        groups: mapGroups(groups),
    };
}

function mapSemanticDifferentialResponse(row) {
    return {
        id:            toLocalId(row.id),
        itemId:        toLocalId(row.did),
        participantId: toLocalId(row.uid),
        value:         toInteger(row.sel) ?? 0,
        justification: toText(row.comment),
        iteration:     toInteger(row.iteration),
        submittedAt:   toIsoDateTime(row.submitted_at),
    };
}

function mapRankingResponse(row) {
    return {
        id:            toLocalId(row.id),
        phaseId:       toLocalId(row.stageid),
        itemId:        toLocalId(row.actorid),
        participantId: toLocalId(row.uid),
        rank:          toInteger(row.orden),
        justification: toText(row.description),
        submittedAt:   toIsoDateTime(row.submitted_at),
    };
}

const RESPONSE_MAPPERS = Object.freeze({
    [DESIGN_TYPE.SEMANTIC_DIFFERENTIAL]: mapSemanticDifferentialResponse,
    [DESIGN_TYPE.RANKING]:               mapRankingResponse,
});

/**
 * Who wrote a chat message: the session's teacher, a participant, an AI
 * service's agent (no user, an agent row), or unknown.
 */
function chatAuthorOf(row, teacher) {
    const userId = toLocalId(row.uid);
    if (userId !== null && userId === teacher.id) {
        return { kind: "teacher", name: teacher.name };
    }
    if (userId !== null) {
        return { kind: "participant", participantId: userId };
    }
    if (toLocalId(row.external_agent_id) !== null && typeof row.agent_service_id === "string") {
        return {
            kind:      "external_agent",
            serviceId: row.agent_service_id,
            name:      typeof row.agent_name === "string" ? row.agent_name : "",
        };
    }
    return { kind: "unknown" };
}

function mapChatMessageBase(row, teacher) {
    return {
        id:                      toLocalId(row.id),
        groupId:                 toLocalId(row.group_id),
        author:                  chatAuthorOf(row, teacher),
        content:                 toText(row.content),
        sentAt:                  toIsoDateTime(row.sent_at),
        replyToId:               toLocalId(row.parent_id),
        externalServiceResultId: toUuid(row.external_service_result_id),
    };
}

const CHAT_MESSAGE_MAPPERS = Object.freeze({
    [DESIGN_TYPE.SEMANTIC_DIFFERENTIAL]: (row, teacher) => ({
        ...mapChatMessageBase(row, teacher),
        itemId: toLocalId(row.did),
    }),
    [DESIGN_TYPE.RANKING]: (row, teacher) => ({
        ...mapChatMessageBase(row, teacher),
        phaseId: toLocalId(row.stageid),
    }),
});

function sourceOf(row) {
    const id = toLocalId(row.source_id);
    return SOURCE_KINDS.has(row.source_kind) && id !== null
        ? { kind: row.source_kind, id }
        : null;
}

function mapAiServiceResult(row) {
    return {
        id:            toUuid(row.id),
        serviceId:     String(row.service_id ?? ""),
        hookName:      String(row.hook_name ?? ""),
        status:        row.status,
        jobId:         toUuid(row.job_id),
        jobHookName:   toText(row.job_hook_name),
        source:        sourceOf(row),
        phaseId:       toLocalId(row.phase_id),
        questionId:    toLocalId(row.question_id),
        groupId:       toLocalId(row.group_id),
        participantId: toLocalId(row.user_id),
        receivedAt:    toIsoDateTime(row.received_at),
        processedAt:   toIsoDateTime(row.processed_at),
        adapterResult: row.adapter_result ?? null,
    };
}

function chatMessageIdsOf(value) {
    return Array.isArray(value) ? value.map(toLocalId) : [];
}

function coverageEvidenceOf(value) {
    return Array.isArray(value) ? value.map(chatMessageIdsOf) : null;
}

function mapMediationDecision(row) {
    return {
        serviceId:                      String(row.service_id ?? ""),
        decisionId:                     toUuid(row.decision_id),
        phaseId:                        toLocalId(row.phase_id),
        questionId:                     toLocalId(row.question_id),
        groupId:                        toLocalId(row.group_id),
        jobId:                          toUuid(row.job_id),
        resultId:                       toUuid(row.result_id),
        decidedAt:                      toIsoDateTime(row.decided_at),
        receivedAt:                     toIsoDateTime(row.received_at),
        record:                         row.record,
        windowChatMessageIds:           chatMessageIdsOf(row.window_chat_message_ids),
        interventionChatMessageId:      toLocalId(row.intervention_chat_message_id),
        coverageEvidenceChatMessageIds: coverageEvidenceOf(row.coverage_evidence_chat_message_ids),
    };
}

// Rows whose required ids or times are not usable cannot be described by
// the schema; they are left out rather than invented.
function hasRequired(document, keys) {
    return keys.every(key => document[key] !== null && document[key] !== undefined);
}

function mapFinalization(row) {
    const requestedAt = toIsoDateTime(row.pending_requested_at);
    return {
        finishedAt: toIsoDateTime(row.finished_at),
        pending:    requestedAt === null
            ? null
            : { endedPhaseId: toLocalId(row.pending_ended_phase_id), requestedAt },
    };
}

/**
 * Builds one activity document.
 *
 * @param {Object} activity - The rows of one session, as activity-queries.js
 *     returns them.
 * @param {Object} activity.session - An ACTIVITY_SESSIONS_SQL row.
 * @param {string} activity.designType - designTypeOf(activity.session).
 * @param {Object[]} activity.phases - PHASES_SQL rows.
 * @param {Object[]} activity.items - Item rows of the design type, with
 *     their `phase_id`.
 * @param {Object[]} activity.groups - GROUPS_SQL rows.
 * @param {Object[]} activity.participants - PARTICIPANTS_SQL rows.
 * @param {Object[]} activity.responses - Response rows of the design type.
 * @param {Object[]} activity.chatMessages - Chat rows of the design type.
 * @param {Object[]} activity.aiServiceResults - AI_SERVICE_RESULTS_SQL rows.
 * @param {Object[]} activity.mediationDecisions - MEDIATION_DECISIONS_SQL rows.
 * @param {string} exportedAt - ISO 8601 time of the package.
 * @returns {Object} An `ethicapp-activity-export/v1` document.
 */
export function buildActivityDocument({
    session,
    designType,
    phases = [],
    items = [],
    groups = [],
    participants = [],
    responses = [],
    chatMessages = [],
    aiServiceResults = [],
    mediationDecisions = [],
}, exportedAt) {
    const teacher = {
        id:   toLocalId(session.creator),
        name: typeof session.teacher_name === "string" ? session.teacher_name : "",
    };
    const itemsByPhase = groupBy(items, row => toLocalId(row.phase_id));
    const groupsByPhase = groupBy(groups, row => toLocalId(row.phase_id));

    return {
        schemaVersion: ACTIVITY_EXPORT_SCHEMA_VERSION,
        kind:          ACTIVITY_EXPORT_KIND,
        exportedAt,
        session:       mapSession(session),
        design:        mapDesign(session, designType),
        participants:  participants
            .map(mapParticipant)
            .filter(participant => participant.id !== null),
        phases: phases
            .filter(row => toLocalId(row.id) !== null)
            .map(row => mapPhase(row, {
                items: (itemsByPhase.get(toLocalId(row.id)) ?? [])
                    .filter(item => toLocalId(item.id) !== null),
                groups: groupsByPhase.get(toLocalId(row.id)) ?? [],
            }, designType)),
        responses: responses
            .map(RESPONSE_MAPPERS[designType])
            .filter(response => response.id !== null),
        chatMessages: chatMessages
            .map(row => CHAT_MESSAGE_MAPPERS[designType](row, teacher))
            .filter(message => message.id !== null),
        aiServices: {
            results: aiServiceResults
                .filter(row => RESULT_STATUSES.has(row.status))
                .map(mapAiServiceResult)
                .filter(result => hasRequired(result, ["id", "receivedAt"])),
            mediationDecisions: mediationDecisions
                .map(mapMediationDecision)
                .filter(decision => hasRequired(decision, [
                    "decisionId", "phaseId", "decidedAt", "receivedAt",
                ]) && isPlainObject(decision.record)),
        },
        finalization: mapFinalization(session),
    };
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Groups rows by a key, keeping their order.
 * @template T
 * @param {T[]} rows
 * @param {(row: T) => unknown} keyOf
 * @returns {Map<unknown, T[]>}
 */
export function groupBy(rows, keyOf) {
    const groups = new Map();
    for (const row of rows) {
        const key = keyOf(row);
        if (!groups.has(key)) {
            groups.set(key, []);
        }
        groups.get(key).push(row);
    }
    return groups;
}
