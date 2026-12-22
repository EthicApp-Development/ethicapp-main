import { poolQuery } from "./external-service-jobs.service.js";

/**
 * Stored mediation decisions (#1222, epic ethicapp-ai-additions#293, V46):
 * the `mediation-decision/v1` records a service's callbacks carry, such as
 * the decisions of Polyadic's Validator in the `contentCoverage` mode, with
 * the room's topic coverage when the record has one (#1233, V47).
 *
 * The adapter validates each record (services/mediation-decision-records.js)
 * and stores the valid ones through createMediationDecisionsAccess(). Each
 * is stored once per service and `decisionId`, so a callback delivered twice
 * adds nothing. The report reads them back through its results reader
 * (external-service-report-results.service.js).
 *
 * The generic model (epic #1364, #1376): a decision records its chat room
 * (`chat_room_id`, V56) in place of a question, and the chat messages it
 * refers to are rows of `external_service_mediation_decision_messages`, one
 * per decision, message and role (epic decision C): `window`,
 * `intervention`, or `evidence` of a topic (`topic_id`). The decision and its
 * links are written by one statement, so a decision is never stored without
 * them. The positional id columns of V46 and V47 (`window_chat_message_ids`,
 * `intervention_chat_message_id`, `coverage_evidence_chat_message_ids`) are
 * still written, aligned with the record, for the readers that need the
 * order (the report's decision rows, the takeout) until #1380 drops them.
 *
 * A decision refers only to messages of its own chat room: a reference
 * resolves only through a job of that room, and a link row is written only
 * for a message of that room, so a message of another group's room in the
 * same session is never linked. A decision without a room resolves and links
 * no message.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function windowReferences(record) {
    const messages = record?.window?.messages;
    return Array.isArray(messages) ? messages : [];
}

// The topics of a record's coverage, or null for a record without one.
function coverageTopics(record) {
    const coverage = record?.topicCoverage;
    if (coverage === null || typeof coverage !== "object" || Array.isArray(coverage)) {
        return null;
    }
    return Array.isArray(coverage.topics) ? coverage.topics : [];
}

function evidenceReferences(topic) {
    return Array.isArray(topic?.evidence) ? topic.evidence : [];
}

// Every message reference of a record: its window's and its coverage's.
function messageReferences(record) {
    return [
        ...windowReferences(record),
        ...(coverageTopics(record) ?? []).flatMap(evidenceReferences),
    ];
}

function positiveIdOrNull(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

// The link table's roles (V56, epic decision C).
export const DECISION_MESSAGE_ROLES = Object.freeze({
    WINDOW:       "window",
    INTERVENTION: "intervention",
    EVIDENCE:     "evidence",
});

/**
 * The rows of `external_service_mediation_decision_messages` of one decision:
 * each resolved message of its window, its intervention message, and each
 * resolved message of a topic's evidence with that topic's id. A reference
 * that names no EthicApp message (null) has no row, and repeated rows are
 * kept once; the stored record keeps both the order and the unresolved
 * references.
 *
 * @param {Object} args
 * @param {Array<number|null>} args.windowChatMessageIds
 * @param {number|null} args.interventionChatMessageId
 * @param {Object[]|null} args.topics - The record's coverage topics, or null.
 * @param {Array<Array<number|null>>|null} args.coverageEvidenceChatMessageIds
 *     Aligned with `topics` and each topic's evidence.
 * @returns {Array<{ chat_message_id: number, role: string, topic_id: string|null }>}
 */
export function decisionMessageLinks({
    windowChatMessageIds = [],
    interventionChatMessageId = null,
    topics = null,
    coverageEvidenceChatMessageIds = null,
}) {
    const links = new Map();
    const add = (chatMessageId, role, topicId = null) => {
        const id = positiveIdOrNull(chatMessageId);
        if (id !== null) {
            links.set(`${id}:${role}:${topicId ?? ""}`,
                { chat_message_id: id, role, topic_id: topicId });
        }
    };
    windowChatMessageIds.forEach(id => add(id, DECISION_MESSAGE_ROLES.WINDOW));
    add(interventionChatMessageId, DECISION_MESSAGE_ROLES.INTERVENTION);
    (topics ?? []).forEach((topic, index) => {
        if (typeof topic?.id !== "string") {
            return;
        }
        (coverageEvidenceChatMessageIds?.[index] ?? [])
            .forEach(id => add(id, DECISION_MESSAGE_ROLES.EVIDENCE, topic.id));
    });
    return [...links.values()];
}

export class ExternalServiceMediationDecisionsService {
    constructor({ dbQuery } = {}) {
        this._db = dbQuery || poolQuery;
    }

    /**
     * EthicApp's chat message ids of the given correlation ids: each one is
     * the id of the `chat-message-received` job that forwarded a message,
     * whose `chat_message_id` is the message (V56, #1376). Only the
     * service's jobs of the session and the chat room are read; without a
     * room nothing resolves.
     * @returns {Promise<Map<string, number>>} Lower-case correlation id ->
     *     chat message id.
     */
    async chatMessageIdsByCorrelation({ serviceId, sessionId, chatRoomId, correlationIds }) {
        const roomId = positiveIdOrNull(chatRoomId);
        const ids = [...new Set(correlationIds
            .filter(id => typeof id === "string" && UUID_PATTERN.test(id))
            .map(id => id.toLowerCase()))];
        if (roomId === null || ids.length === 0) {
            return new Map();
        }
        const rows = await this._db(
            `SELECT id::text AS correlation_id, chat_message_id
             FROM external_service_jobs
             WHERE service_id = $1
               AND session_id = $2
               AND chat_room_id = $3
               AND chat_message_id IS NOT NULL
               AND id = ANY($4::uuid[])`,
            [serviceId, sessionId, roomId, ids]
        );
        return new Map(rows.map(row => [String(row.correlation_id).toLowerCase(),
            positiveIdOrNull(row.chat_message_id)]));
    }

    /**
     * Stores validated records of one callback, each once.
     *
     * @param {Object} args
     * @param {string} args.serviceId
     * @param {number} args.sessionId
     * @param {number} args.phaseId
     * @param {number|null} [args.groupId]
     * @param {number|null} [args.chatRoomId] - The decision's room (#1376).
     * @param {string|null} [args.jobId] - The job the callback correlated with.
     * @param {string|null} [args.resultId] - The callback's result row.
     * @param {Array<{ record: Object, interventionChatMessageId?: number|null }>} args.decisions
     * @returns {Promise<{ stored: string[], duplicates: string[] }>} The
     *     decision ids stored now, and those already stored.
     */
    async recordDecisions({
        serviceId,
        sessionId,
        phaseId,
        groupId = null,
        chatRoomId = null,
        jobId = null,
        resultId = null,
        decisions,
    }) {
        const stored = [];
        const duplicates = [];
        if (!Array.isArray(decisions) || decisions.length === 0) {
            return { stored, duplicates };
        }

        const chatMessageIds = await this.chatMessageIdsByCorrelation({
            serviceId,
            sessionId,
            chatRoomId,
            correlationIds: decisions.flatMap(({ record }) => messageReferences(record)
                .map(reference => reference?.correlationId)),
        });
        const chatMessageIdOf = reference => {
            const correlationId = reference?.correlationId;
            return typeof correlationId === "string"
                ? chatMessageIds.get(correlationId.toLowerCase()) ?? null
                : null;
        };

        for (const { record, interventionChatMessageId = null } of decisions) {
            const windowChatMessageIds = windowReferences(record).map(chatMessageIdOf);
            // Aligned with the coverage's topics and each topic's evidence;
            // null for a record without coverage (#1233, V47).
            const topics = coverageTopics(record);
            const coverageEvidenceChatMessageIds = topics
                ? topics.map(topic => evidenceReferences(topic).map(chatMessageIdOf))
                : null;
            const links = decisionMessageLinks({
                windowChatMessageIds,
                interventionChatMessageId: positiveIdOrNull(interventionChatMessageId),
                topics,
                coverageEvidenceChatMessageIds,
            });
            const rows = await this._db(
                `WITH decision AS (
                     INSERT INTO external_service_mediation_decisions
                         (service_id, decision_id, session_id, phase_id, group_id, chat_room_id,
                          job_id, result_id, decided_at, record, window_chat_message_ids,
                          intervention_chat_message_id, coverage_evidence_chat_message_ids)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::bigint[], $12,
                             $13::jsonb)
                     ON CONFLICT (service_id, decision_id) DO NOTHING
                     RETURNING id
                 ),
                 links AS (
                     INSERT INTO external_service_mediation_decision_messages
                         (decision_id, chat_message_id, role, topic_id)
                     SELECT decision.id, link.chat_message_id, link.role, link.topic_id
                     FROM decision
                     CROSS JOIN jsonb_to_recordset($14::jsonb)
                         AS link(chat_message_id integer, role text, topic_id text)
                     WHERE EXISTS (
                         SELECT 1 FROM chat_messages AS message
                         WHERE message.id = link.chat_message_id
                           AND message.chat_room_id = $6
                     )
                     ON CONFLICT DO NOTHING
                 )
                 SELECT id FROM decision`,
                [
                    serviceId, record.decisionId, sessionId, phaseId, groupId,
                    positiveIdOrNull(chatRoomId),
                    jobId, resultId, record.decidedAt, JSON.stringify(record),
                    windowChatMessageIds, positiveIdOrNull(interventionChatMessageId),
                    coverageEvidenceChatMessageIds === null
                        ? null
                        : JSON.stringify(coverageEvidenceChatMessageIds),
                    JSON.stringify(links),
                ]
            );
            (rows.length > 0 ? stored : duplicates).push(record.decisionId);
        }
        return { stored, duplicates };
    }
}

/**
 * The mediation decisions of one service, as an adapter receives them in
 * register(). Errors propagate; the adapter decides how a failed write
 * degrades.
 */
export function createMediationDecisionsAccess(store, serviceId) {
    return Object.freeze({
        record: options => store.recordDecisions({ ...options, serviceId }),
    });
}

export const externalServiceMediationDecisionsService =
    new ExternalServiceMediationDecisionsService();
