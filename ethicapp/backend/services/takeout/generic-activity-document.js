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
    toInteger,
    toIsoDateTime,
    toJsonObject,
    toLocalId,
    toText,
    toUuid,
} from "./activity-document-common.js";

/**
 * The activity document of the generic item model, `ethicapp-activity-export/v2`
 * (canonical-schemas/takeout/ethicapp-activity-export-v2.schema.json, #1379,
 * epic #1364 decision G), built from the rows of activity-queries.js and
 * generic-activity-queries.js. Pure functions: no database, no file, no call
 * to a service.
 *
 * The document holds the design the activity ran, as its snapshot (#1368),
 * never the live design; each phase with its groups, item instances
 * (superseded ones included, each with its stored text revisions) and chat
 * rooms; every response iteration; every chat message; the AI service
 * results and mediation decisions, which refer to item instances, responses,
 * messages and rooms by id; and the activity's phase restarts (epic #1414,
 * #1421). Values are mapped defensively (activity-document-common.js).
 *
 * No one is named as the author of a correction or a restart: only the
 * activity's teacher, who makes the package, can correct or restart it.
 */

export const GENERIC_ACTIVITY_EXPORT_SCHEMA_VERSION = "ethicapp-activity-export/v2";

const CHAT_CONTENT_TYPES = new Set(["text/plain", "text/markdown"]);
const DECISION_MESSAGE_ROLES = new Set(["window", "intervention", "evidence"]);
const TOPIC_ID_PATTERN = /^T[1-9][0-9]*$/;
const ITEM_TYPE_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const SCHEMA_ID_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*\/v[1-9][0-9]*$/;
const RESPONSE_SCHEMA_ID_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*-response\/v[1-9][0-9]*$/;
const DESIGN_SCHEMA_VERSION_PATTERN = /^ethicapp-design\/v[1-9][0-9]*$/;

function matching(pattern, value) {
    return typeof value === "string" && pattern.test(value) ? value : null;
}

/**
 * The design the activity ran: the design row's UUID, and the activity's
 * snapshot as stored, with its title and schema version. Every activity has
 * a snapshot (V57); one that cannot be read gives a design that does not
 * validate, which fails the package rather than describing another design.
 */
function mapDesign(session, snapshot) {
    return {
        designUuid:    toUuid(session.design_uuid),
        title:         snapshot ? toText(snapshot.title) : null,
        schemaVersion: matching(DESIGN_SCHEMA_VERSION_PATTERN, session.design_schema_version)
            ?? matching(DESIGN_SCHEMA_VERSION_PATTERN, snapshot?.schemaVersion),
        snapshot,
    };
}

/**
 * The key of the snapshot's phase that a phase runs: the phase numbered
 * `number` from 1, as the runtime finds it (helpers/activity-design.js).
 */
function designPhaseKeyOf(snapshot, number) {
    const phases = Array.isArray(snapshot?.phases) ? snapshot.phases : [];
    const index = toLocalId(number);
    return index !== null && index <= phases.length ? toUuid(phases[index - 1]?.key) : null;
}

/**
 * A stored revision of an item instance (`item_instance_revisions`, V59):
 * its number, its definition, when it took effect and the teacher's reason.
 * Revision 1 is dated when the instance was materialized and has no reason.
 */
function mapItemRevision(row) {
    return {
        revision:    toLocalId(row.revision),
        definition:  toJsonObject(row.definition),
        correctedAt: toIsoDateTime(row.corrected_at),
        reason:      toText(row.reason),
    };
}

function mapItemInstance(row, revisionRows = []) {
    const supersededAt = toIsoDateTime(row.superseded_at);
    return {
        id:               toLocalId(row.id),
        itemKey:          toUuid(row.item_key),
        position:         toInteger(row.position),
        itemType:         matching(ITEM_TYPE_PATTERN, row.item_type),
        definitionSchema: matching(SCHEMA_ID_PATTERN, row.definition_schema),
        definition:       toJsonObject(row.definition),
        revision:         toLocalId(row.revision),
        createdAt:        toIsoDateTime(row.created_at),
        superseded:       supersededAt !== null,
        supersededAt,
        revisions:        revisionRows
            .map(mapItemRevision)
            .filter(revision => hasRequired(revision, ["revision", "definition", "correctedAt"])),
    };
}

function isUsableItemInstance(instance) {
    return hasRequired(instance, [
        "id", "itemKey", "position", "itemType", "definitionSchema", "definition", "revision",
    ]) && instance.position >= 0;
}

function mapChatRoom(row) {
    return {
        id:       toLocalId(row.id),
        groupId:  toLocalId(row.group_id),
        openedAt: toIsoDateTime(row.opened_at),
        closedAt: toIsoDateTime(row.closed_at),
    };
}

function mapPhase(row, { snapshot, groups, itemInstances, revisionsByInstance, chatRooms }) {
    const revisionsOf = instance => revisionsByInstance.get(toLocalId(instance.id)) ?? [];
    const instances = itemInstances
        .map(instance => mapItemInstance(instance, revisionsOf(instance)))
        .filter(isUsableItemInstance);
    return {
        ...mapPhaseColumns(row),
        designPhaseKey: designPhaseKeyOf(snapshot, row.number),
        groups:         mapGroups(groups),
        itemInstances:  instances,
        chatRooms:      chatRooms.map(mapChatRoom).filter(room => room.id !== null),
    };
}

/**
 * A restart of a phase in progress (`phase_restarts`, V59, #1417): its phase,
 * when it happened, the teacher's reason, whether a structural correction
 * caused it, and how many item instances it superseded, chat rooms it
 * closed and AI service jobs it cancelled. Those instances' `supersededAt`
 * and rooms' `closedAt` are its `restartedAt`: one transaction wrote them
 * all with the same time (epic #1414, wave 2 contract 11).
 */
function mapPhaseRestart(row) {
    return {
        id:                   toLocalId(row.id),
        phaseId:              toLocalId(row.phase_id),
        phaseNumber:          toInteger(row.phase_number),
        restartedAt:          toIsoDateTime(row.restarted_at),
        reason:               toText(row.reason),
        structuralCorrection: row.structural_correction === true,
        supersededInstances:  toCount(row.superseded_instances),
        closedRooms:          toCount(row.closed_rooms),
        cancelledJobs:        toCount(row.cancelled_jobs),
    };
}

function toCount(value) {
    const count = toInteger(value);
    return count !== null && count >= 0 ? count : null;
}

function mapResponse(row) {
    return {
        id:             toLocalId(row.id),
        itemInstanceId: toLocalId(row.item_instance_id),
        participantId:  toLocalId(row.user_id),
        groupId:        toLocalId(row.group_id),
        responseSchema: matching(RESPONSE_SCHEMA_ID_PATTERN, row.response_schema),
        body:           toJsonObject(row.body),
        itemRevision:   toLocalId(row.item_revision),
        iteration:      toLocalId(row.iteration),
        submittedAt:    toIsoDateTime(row.submitted_at),
    };
}

function mapChatMessage(row, teacher) {
    return {
        id:                      toLocalId(row.id),
        chatRoomId:              toLocalId(row.chat_room_id),
        itemInstanceId:          toLocalId(row.item_instance_id),
        author:                  chatAuthorOf(row, teacher),
        content:                 typeof row.content === "string" ? row.content : "",
        contentType:             oneOf(CHAT_CONTENT_TYPES, row.content_type) ?? "text/plain",
        sentAt:                  toIsoDateTime(row.created_at),
        replyToId:               toLocalId(row.parent_id),
        externalServiceResultId: toUuid(row.external_service_result_id),
    };
}

function mapAiServiceResult(row) {
    return {
        id:             toUuid(row.id),
        serviceId:      String(row.service_id ?? ""),
        hookName:       String(row.hook_name ?? ""),
        status:         row.status,
        jobId:          toUuid(row.job_id),
        jobHookName:    toText(row.job_hook_name),
        phaseId:        toLocalId(row.phase_id),
        groupId:        toLocalId(row.group_id),
        participantId:  toLocalId(row.user_id),
        itemInstanceId: toLocalId(row.item_instance_id),
        responseId:     toLocalId(row.response_id),
        chatMessageId:  toLocalId(row.chat_message_id),
        chatRoomId:     toLocalId(row.chat_room_id),
        receivedAt:     toIsoDateTime(row.received_at),
        processedAt:    toIsoDateTime(row.processed_at),
        adapterResult:  row.adapter_result ?? null,
    };
}

function mapDecisionMessage(row) {
    const role = oneOf(DECISION_MESSAGE_ROLES, row.role);
    const topicId = matching(TOPIC_ID_PATTERN, row.topic_id);
    return {
        chatMessageId: toLocalId(row.chat_message_id),
        role,
        topicId:       role === "evidence" ? topicId : null,
    };
}

function isUsableDecisionMessage(link) {
    return link.chatMessageId !== null && link.role !== null
        && (link.role !== "evidence" || link.topicId !== null);
}

function mapMediationDecision(row, messageRows) {
    return {
        serviceId:      String(row.service_id ?? ""),
        decisionId:     toUuid(row.decision_id),
        phaseId:        toLocalId(row.phase_id),
        groupId:        toLocalId(row.group_id),
        chatRoomId:     toLocalId(row.chat_room_id),
        itemInstanceId: toLocalId(row.item_instance_id),
        jobId:          toUuid(row.job_id),
        resultId:       toUuid(row.result_id),
        decidedAt:      toIsoDateTime(row.decided_at),
        receivedAt:     toIsoDateTime(row.received_at),
        record:         row.record,
        messages:       messageRows.map(mapDecisionMessage).filter(isUsableDecisionMessage),
    };
}

/**
 * Builds one activity document of the generic item model.
 *
 * @param {Object} activity - The rows of one session.
 * @param {Object} activity.session - An ACTIVITY_SESSIONS_SQL row, with its
 *     `design_snapshot` and `design_schema_version`.
 * @param {Object[]} activity.phases - PHASES_SQL rows.
 * @param {Object[]} activity.groups - GROUPS_SQL rows.
 * @param {Object[]} activity.participants - PARTICIPANTS_SQL rows.
 * @param {Object[]} activity.itemInstances - ITEM_INSTANCES_SQL rows.
 * @param {Object[]} activity.itemInstanceRevisions - ITEM_INSTANCE_REVISIONS_SQL
 *     rows.
 * @param {Object[]} activity.phaseRestarts - PHASE_RESTARTS_SQL rows.
 * @param {Object[]} activity.chatRooms - CHAT_ROOMS_SQL rows.
 * @param {Object[]} activity.responses - RESPONSES_SQL rows.
 * @param {Object[]} activity.chatMessages - CHAT_MESSAGES_SQL rows.
 * @param {Object[]} activity.aiServiceResults - AI_SERVICE_RESULTS_SQL rows
 *     of generic-activity-queries.js.
 * @param {Object[]} activity.mediationDecisions - MEDIATION_DECISIONS_SQL rows
 *     of generic-activity-queries.js.
 * @param {Object[]} activity.mediationDecisionMessages -
 *     MEDIATION_DECISION_MESSAGES_SQL rows.
 * @param {string} exportedAt - ISO 8601 time of the package.
 * @returns {Object} An `ethicapp-activity-export/v2` document.
 */
export function buildGenericActivityDocument({
    session,
    phases = [],
    groups = [],
    participants = [],
    itemInstances = [],
    itemInstanceRevisions = [],
    phaseRestarts = [],
    chatRooms = [],
    responses = [],
    chatMessages = [],
    aiServiceResults = [],
    mediationDecisions = [],
    mediationDecisionMessages = [],
}, exportedAt) {
    const teacher = teacherOf(session);
    const snapshot = toJsonObject(session.design_snapshot);
    const byPhase = rows => groupBy(rows, row => toLocalId(row.phase_id));
    const groupsByPhase = byPhase(groups);
    const itemsByPhase = byPhase(itemInstances);
    const revisionsByInstance = groupBy(itemInstanceRevisions,
        row => toLocalId(row.item_instance_id));
    const roomsByPhase = byPhase(chatRooms);
    const linksByDecision = groupBy(mediationDecisionMessages,
        row => toLocalId(row.decision_row_id));

    return {
        schemaVersion: GENERIC_ACTIVITY_EXPORT_SCHEMA_VERSION,
        kind:          ACTIVITY_EXPORT_KIND,
        exportedAt,
        session:       mapSession(session),
        design:        mapDesign(session, snapshot),
        participants:  mapParticipants(participants),
        phases:        phases
            .filter(row => toLocalId(row.id) !== null)
            .map((row) => {
                const phaseId = toLocalId(row.id);
                return mapPhase(row, {
                    snapshot,
                    groups:        groupsByPhase.get(phaseId) ?? [],
                    itemInstances: itemsByPhase.get(phaseId) ?? [],
                    revisionsByInstance,
                    chatRooms:     roomsByPhase.get(phaseId) ?? [],
                });
            }),
        restarts: phaseRestarts
            .map(mapPhaseRestart)
            .filter(restart => hasRequired(restart, [
                "id", "phaseId", "phaseNumber", "restartedAt", "supersededInstances",
                "closedRooms", "cancelledJobs",
            ])),
        responses: responses
            .map(mapResponse)
            .filter(response => hasRequired(response, [
                "id", "itemInstanceId", "participantId", "responseSchema", "body",
                "itemRevision", "iteration", "submittedAt",
            ])),
        chatMessages: chatMessages
            .map(row => mapChatMessage(row, teacher))
            .filter(message => hasRequired(message, ["id", "chatRoomId", "sentAt"])),
        aiServices: {
            results: aiServiceResults
                .filter(row => RESULT_STATUSES.has(row.status))
                .map(mapAiServiceResult)
                .filter(result => hasRequired(result, ["id", "receivedAt"])),
            mediationDecisions: mediationDecisions
                .map(row => mapMediationDecision(row,
                    linksByDecision.get(toLocalId(row.row_id)) ?? []))
                .filter(decision => hasRequired(decision, [
                    "decisionId", "phaseId", "decidedAt", "receivedAt",
                ]) && isPlainObject(decision.record)),
        },
        finalization: mapFinalization(session),
    };
}
