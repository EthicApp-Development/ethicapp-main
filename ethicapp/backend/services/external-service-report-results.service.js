import {
    JOB_SOURCE_KIND,
    normalizeJobSource,
    poolQuery,
    RESULT_STATUS,
} from "./external-service-jobs.service.js";

/**
 * What the collecting hooks read from EthicApp's database: which services
 * worked in a session, and each service's stored results for it. It only
 * reads; the collecting dispatches create no job or result rows.
 *
 * - `report-building` (epic #620, #944) reads a service's results for the
 *   report's session (createReportResultsReader());
 * - `student-results-reading` (epic #1123, #1125) reads them for one student
 *   of the session (createStudentResultsReader()).
 */

// The filters a results reader accepts, mapped to the columns they compare.
// `hookName` is the hook of the job a result answers (a result's own
// `hook_name` is always `callback-received`).
const RESULT_FILTER_COLUMNS = Object.freeze({
    hookName:       "j.hook_name",
    phaseId:        "r.phase_id",
    itemInstanceId: "r.item_instance_id",
    userId:         "r.user_id",
    groupId:        "r.group_id",
});

function isPositiveInteger(value) {
    return Number.isInteger(value) && value > 0;
}

// The filters of a student results reader: its user is part of its scope.
const STUDENT_RESULT_FILTERS = Object.freeze(["hookName", "phaseId", "itemInstanceId"]);

function validFilters(filters, allowedKeys = Object.keys(RESULT_FILTER_COLUMNS)) {
    if (filters === undefined || filters === null) {
        return {};
    }
    if (typeof filters !== "object" || Array.isArray(filters)) {
        throw new TypeError("Result filters must be an object.");
    }

    const unknown = Object.keys(filters).filter(key => !allowedKeys.includes(key));
    if (unknown.length > 0) {
        throw new TypeError(`Unknown result filters: ${unknown.join(", ")}.`);
    }

    const valid = {};
    for (const [key, value] of Object.entries(filters)) {
        if (value === undefined) {
            continue;
        }
        const isValid = key === "hookName"
            ? typeof value === "string" && value.length > 0
            : isPositiveInteger(value);
        if (!isValid) {
            throw new TypeError(`Result filter ${key} must be ${
                key === "hookName" ? "a hook name" : "a positive integer"}.`);
        }
        valid[key] = value;
    }
    return valid;
}

// The response or chat message the result answers (#946), from the foreign
// keys of V56 (#1375, epic #1364): the result's own `response_id` or
// `chat_message_id`, else its job's. Null when neither names one (other
// hooks, a result with no job). Report rows are keyed by `responses` and
// `chat_messages` ids, which the foreign keys name.
function jobSourceFromRow(row) {
    const { RESPONSE, CHAT_MESSAGE } = JOB_SOURCE_KIND;
    const source = normalizeJobSource({ kind: RESPONSE, id: row.source_response_id })
        ?? normalizeJobSource({ kind: CHAT_MESSAGE, id: row.source_chat_message_id });
    return source ? Object.freeze(source) : null;
}

function isoOrNull(value) {
    return value instanceof Date ? value.toISOString() : value ?? null;
}

function idOrNull(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// The record's message references, as mediation-decision/v1 holds them:
// its window's, and each coverage topic's evidence, or null for a record
// without coverage (#1233).
function windowReferencesOf(record) {
    const messages = record?.window?.messages;
    return Array.isArray(messages) ? messages : [];
}

function coverageTopicsOf(record) {
    const coverage = record?.topicCoverage;
    if (coverage === null || typeof coverage !== "object" || Array.isArray(coverage)) {
        return null;
    }
    return Array.isArray(coverage.topics) ? coverage.topics : [];
}

function evidenceReferencesOf(topic) {
    return Array.isArray(topic?.evidence) ? topic.evidence : [];
}

// Lower-case correlation id -> chat message id, over the decision's links of
// one role (and topic, for evidence). A link carries the ids of the jobs that
// forwarded its message, which are the correlation ids the record's
// references name.
function linkedIdsByCorrelation(links, role, topicId = null) {
    const ids = new Map();
    for (const link of links) {
        if (link?.role !== role || (link.topicId ?? null) !== topicId) {
            continue;
        }
        const chatMessageId = idOrNull(link.chatMessageId);
        for (const correlationId of Array.isArray(link.correlationIds) ? link.correlationIds : []) {
            if (chatMessageId !== null && typeof correlationId === "string") {
                ids.set(correlationId.toLowerCase(), chatMessageId);
            }
        }
    }
    return ids;
}

function alignedIds(references, idsByCorrelation) {
    return Object.freeze(references.map(reference => {
        const correlationId = reference?.correlationId;
        return typeof correlationId === "string"
            ? idsByCorrelation.get(correlationId.toLowerCase()) ?? null
            : null;
    }));
}

/**
 * The chat message ids of a decision, aligned with its record, from its rows
 * of `external_service_mediation_decision_messages` (V56, epic decision C):
 * one id or null per window reference, the intervention message or null,
 * and, for a record with coverage, one array per topic aligned with its
 * evidence (null without coverage). A reference whose message has no link of
 * its role is null, as it was when the decision was stored.
 *
 * @param {Object|null} record - The stored mediation-decision/v1 record.
 * @param {Array<{ chatMessageId, role, topicId, correlationIds }>} links
 */
export function decisionMessageIdsOf(record, links) {
    const rows = Array.isArray(links) ? links : [];
    const intervention = rows.find(link => link?.role === "intervention");
    const topics = coverageTopicsOf(record);
    return {
        windowChatMessageIds: alignedIds(windowReferencesOf(record),
            linkedIdsByCorrelation(rows, "window")),
        interventionChatMessageId:      idOrNull(intervention?.chatMessageId),
        coverageEvidenceChatMessageIds: topics === null
            ? null
            : Object.freeze(topics.map(topic => alignedIds(evidenceReferencesOf(topic),
                typeof topic?.id === "string"
                    ? linkedIdsByCorrelation(rows, "evidence", topic.id)
                    : new Map()))),
    };
}

// A stored mediation decision (#1222, V46) with the job its callback
// correlated with, normally the room job of its room (#833). `chatRoomId` is
// the decision's chat room (V56, #1376), which replaced its room's question;
// its message ids come from its links (decisionMessageIdsOf()).
function mediationDecisionFromRow(row) {
    const job = row.job_id
        ? Object.freeze({
            id:                  row.job_id,
            kind:                row.job_kind ?? null,
            createdAt:           isoOrNull(row.job_created_at),
            instantiationReport: row.job_instantiation_report ?? null,
        })
        : null;
    const messageIds = decisionMessageIdsOf(row.record ?? null, row.message_links);
    return Object.freeze({
        id:                             row.id,
        decisionId:                     row.decision_id,
        phaseId:                        row.phase_id ?? null,
        chatRoomId:                     row.chat_room_id ?? null,
        groupId:                        row.group_id ?? null,
        resultId:                       row.result_id ?? null,
        record:                         row.record ?? null,
        windowChatMessageIds:           messageIds.windowChatMessageIds,
        interventionChatMessageId:      messageIds.interventionChatMessageId,
        coverageEvidenceChatMessageIds: messageIds.coverageEvidenceChatMessageIds,
        decidedAt:                      isoOrNull(row.decided_at),
        receivedAt:                     isoOrNull(row.received_at),
        job,
    });
}

function resultFromRow(row) {
    return Object.freeze({
        id:             row.id,
        jobId:          row.job_id ?? null,
        hookName:       row.job_hook_name ?? null,
        status:         row.status,
        phaseId:        row.phase_id ?? null,
        // The references the result copied from its job (V56, #1376).
        itemInstanceId: row.item_instance_id ?? null,
        chatRoomId:     row.chat_room_id ?? null,
        groupId:        row.group_id ?? null,
        userId:         row.user_id ?? null,
        source:         jobSourceFromRow(row),
        rawPayload:     row.raw_payload ?? null,
        adapterResult:  row.adapter_result ?? null,
        receivedAt:     row.received_at instanceof Date
            ? row.received_at.toISOString()
            : row.received_at ?? null,
    });
}

export class ExternalServiceReportResultsService {
    constructor({ dbQuery } = {}) {
        this._db = dbQuery || poolQuery;
    }

    /**
     * The ids of the services with at least one job (hook or room) in the
     * session.
     * @returns {Promise<string[]>}
     */
    async listSessionServiceIds(sessionId) {
        const rows = await this._db(
            `SELECT DISTINCT service_id
             FROM external_service_jobs
             WHERE session_id = $1`,
            [sessionId]
        );
        return rows.map(row => row.service_id);
    }

    /**
     * One service's results for one session, oldest first. Unconsumed
     * (`pending`) results are left out: no handler ever processed them.
     * @returns {Promise<Object[]>} Raw rows.
     */
    async listResults({ serviceId, sessionId, filters = {} }) {
        const clauses = ["r.service_id = $1", "r.session_id = $2", "r.status <> $3"];
        const params  = [serviceId, sessionId, RESULT_STATUS.PENDING];
        for (const [key, value] of Object.entries(filters)) {
            params.push(value);
            clauses.push(`${RESULT_FILTER_COLUMNS[key]} = $${params.length}`);
        }

        return this._db(
            `SELECT r.id, r.job_id, r.service_id, r.session_id, r.status,
                    r.phase_id, r.group_id, r.user_id,
                    r.item_instance_id, r.chat_room_id,
                    r.raw_payload, r.adapter_result, r.received_at,
                    j.hook_name AS job_hook_name,
                    COALESCE(r.response_id, j.response_id) AS source_response_id,
                    COALESCE(r.chat_message_id, j.chat_message_id) AS source_chat_message_id
             FROM external_service_results r
             LEFT JOIN external_service_jobs j ON j.id = r.job_id
             WHERE ${clauses.join(" AND ")}
             ORDER BY r.received_at ASC, r.id ASC`,
            params
        );
    }

    /**
     * One service's stored mediation decisions for one session (#1222),
     * oldest decision first, each with the job its callback correlated with
     * and its message links (V56): `message_links` holds each link's
     * `chatMessageId`, `role`, `topicId` and `correlationIds`, the ids of the
     * service's jobs that forwarded its message.
     * @returns {Promise<Object[]>} Raw rows.
     */
    async listMediationDecisions({ serviceId, sessionId }) {
        return this._db(
            `SELECT d.id, d.service_id, d.session_id, d.decision_id::text AS decision_id,
                    d.phase_id, d.chat_room_id, d.group_id, d.result_id, d.record,
                    d.decided_at, d.received_at, d.job_id,
                    j.kind AS job_kind, j.created_at AS job_created_at,
                    j.instantiation_report AS job_instantiation_report,
                    COALESCE((
                        SELECT json_agg(json_build_object(
                                   'chatMessageId', link.chat_message_id,
                                   'role', link.role,
                                   'topicId', link.topic_id,
                                   'correlationIds', COALESCE((
                                       SELECT json_agg(forwarding.id::text)
                                       FROM external_service_jobs forwarding
                                       WHERE forwarding.service_id = d.service_id
                                         AND forwarding.chat_message_id = link.chat_message_id
                                   ), '[]'::json)
                               ) ORDER BY link.role, link.chat_message_id, link.topic_id)
                        FROM external_service_mediation_decision_messages link
                        WHERE link.decision_id = d.id
                    ), '[]'::json) AS message_links
             FROM external_service_mediation_decisions d
             LEFT JOIN external_service_jobs j ON j.id = d.job_id
             WHERE d.service_id = $1 AND d.session_id = $2
             ORDER BY d.decided_at ASC, d.id ASC`,
            [serviceId, sessionId]
        );
    }
}

/**
 * The results reader a `report-building` handler receives: the only data
 * access it gets, bound to its own service and the report's session.
 *
 * `list({ hookName?, phaseId?, itemInstanceId?, userId?, groupId? })` resolves
 * to frozen `{ id, jobId, hookName, status, phaseId, itemInstanceId,
 * chatRoomId, groupId, userId,
 * source, rawPayload, adapterResult, receivedAt }`, oldest first. `source` is
 * the `{ kind, id }` of the response or chat message the result answers
 * (#946), read from the V56 foreign keys of the result or its job (#1375):
 * `kind` is `response` (a `responses` id) or `chat_message` (a
 * `chat_messages` id), and `id` a Number. It is null when neither names one.
 * Unknown or malformed filters reject with a TypeError.
 *
 * `mediationDecisions()` resolves to the service's stored mediation decisions
 * of the session (#1222), oldest first, each with the job its callback
 * correlated with (see mediationDecisionFromRow()).
 */
export function createReportResultsReader(store, { serviceId, sessionId }) {
    return Object.freeze({
        async list(filters) {
            const rows = await store.listResults({
                serviceId,
                sessionId,
                filters: validFilters(filters),
            });
            // The query is already scoped; this guards the scope against a
            // store that is not.
            return rows
                .filter(row => row.service_id === serviceId && Number(row.session_id) === sessionId)
                .map(resultFromRow);
        },

        // The service's stored mediation decisions of the session (#1222),
        // oldest first; empty for a store that keeps none.
        async mediationDecisions() {
            if (typeof store.listMediationDecisions !== "function") {
                return [];
            }
            const rows = await store.listMediationDecisions({ serviceId, sessionId });
            return rows
                .filter(row => row.service_id === serviceId && Number(row.session_id) === sessionId)
                .map(mediationDecisionFromRow);
        },
    });
}

/**
 * The results reader a `student-results-reading` handler receives (#1125):
 * the only data access it gets, bound to its own service, the session and
 * one student, the user the results' jobs were dispatched for.
 *
 * `list({ hookName?, phaseId?, itemInstanceId? })` resolves to the same frozen
 * results as createReportResultsReader(), oldest first, `pending` ones left
 * out. `userId` and `groupId` are not filters: the user is fixed and a
 * group's results are not the student's. Unknown or malformed filters reject
 * with a TypeError.
 *
 * `onRead(result)` is called with every result the reader returns; the
 * collecting dispatch uses it to accept only entries that cite one of them.
 */
export function createStudentResultsReader(
    store,
    { serviceId, sessionId, userId },
    { onRead } = {}
) {
    return Object.freeze({
        async list(filters) {
            const rows = await store.listResults({
                serviceId,
                sessionId,
                filters: { ...validFilters(filters, STUDENT_RESULT_FILTERS), userId },
            });
            // The query is already scoped; this guards the scope against a
            // store that is not.
            const results = rows
                .filter(row => row.service_id === serviceId
                    && Number(row.session_id) === sessionId
                    && Number(row.user_id) === userId)
                .map(resultFromRow);
            for (const result of results) {
                onRead?.(result);
            }
            return results;
        },
    });
}

export const externalServiceReportResultsService = new ExternalServiceReportResultsService();
