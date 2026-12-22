import { designTitleOf } from "../../helpers/teacher-activity-list.js";
import {
    ACTIVITY_EXPORT_KIND,
    RESULT_STATUSES,
    chatAuthorOf,
    groupBy,
    hasRequired,
    isPlainObject,
    mapFinalization,
    mapGroups,
    mapParticipants,
    mapPhaseColumns,
    mapSession,
    oneOf,
    teacherOf,
    toBoolean,
    toInteger,
    toIsoDateTime,
    toLocalId,
    toText,
    toUuid,
} from "./activity-document-common.js";

/**
 * The activity document of a takeout package, `ethicapp-activity-export/v1`
 * (canonical-schemas/takeout/ethicapp-activity-export-v1.schema.json), built
 * from the rows of activity-queries.js (#1301, epic #1296). Pure functions:
 * no database, no file, no call to a service.
 *
 * Values are mapped defensively (activity-document-common.js), so that the
 * document validates whatever the legacy columns hold. The generic item
 * model's activities are exported as `ethicapp-activity-export/v2`
 * (generic-activity-document.js); #1380 removes this format with the legacy
 * tables.
 */

export const ACTIVITY_EXPORT_SCHEMA_VERSION = "ethicapp-activity-export/v1";
export { ACTIVITY_EXPORT_KIND, groupBy, toIsoDateTime, toLocalId };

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

const TEXT_CONTENT_TYPES = new Set(["text/plain", "text/markdown"]);
const SOURCE_KINDS = new Set(["response", "chat_message"]);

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

function mapDesign(row, designType) {
    return {
        designUuid: toUuid(row.design_uuid),
        designType,
        title:      designTitleOf(row),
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

function mapPhase(row, { items, groups }, designType) {
    return {
        ...mapPhaseColumns(row),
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
    const teacher = teacherOf(session);
    const itemsByPhase = groupBy(items, row => toLocalId(row.phase_id));
    const groupsByPhase = groupBy(groups, row => toLocalId(row.phase_id));

    return {
        schemaVersion: ACTIVITY_EXPORT_SCHEMA_VERSION,
        kind:          ACTIVITY_EXPORT_KIND,
        exportedAt,
        session:       mapSession(session),
        design:        mapDesign(session, designType),
        participants:  mapParticipants(participants),
        phases:        phases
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
