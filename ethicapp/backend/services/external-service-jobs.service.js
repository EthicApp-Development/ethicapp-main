import pkg from "pg";
import { dbconnString } from "../config/database.config.js";

const { Pool } = pkg;

export const JOB_STATUS = Object.freeze({
    PENDING:           "pending",
    DISPATCHED:        "dispatched",
    CALLBACK_RECEIVED: "callback-received",
    COMPLETED:         "completed",
    FAILED:            "failed",
    SKIPPED:           "skipped",
    EXPIRED:           "expired",
    // Room jobs only (#833): the room exists and accepts callbacks; the room
    // was closed or superseded.
    OPEN:              "open",
    CLOSED:            "closed",
    // Hook jobs only (V59, epic #1414 decision 6): a pending or dispatched job
    // of an item instance a phase restart superseded, or of a chat room it
    // closed. Set by the restart's transaction; terminal, and never changed
    // afterwards: a callback for it is stored and discarded
    // (external-service-callback-discards.js).
    CANCELLED:         "cancelled",
});

// A job's kind (#833). A hook job is one dispatch of one hook, completed by
// its outcome. A room job is opened by an adapter for one room (session,
// phase, group) and accepts repeated callbacks until it is closed.
export const JOB_KIND = Object.freeze({
    HOOK: "hook",
    ROOM: "room",
});

// The room job statuses that accept callbacks. A callback may arrive while
// the room is being created, before its job is open.
export const LIVE_ROOM_JOB_STATUSES = Object.freeze([JOB_STATUS.PENDING, JOB_STATUS.OPEN]);

export const RESULT_STATUS = Object.freeze({
    CALLBACK_RECEIVED:   "callback-received",
    COMPLETED:           "completed",
    FAILED:              "failed",
    UNKNOWN_CORRELATION: "unknown-correlation",
    // Received, not yet consumed (#815). Every callback is recorded in this
    // state; claimResult() consumes it right before any handler runs, moving
    // it to callback-received or unknown-correlation. Until then a retry with
    // the same eventId is authorized again instead of being dropped.
    PENDING:             "pending",
});

// The statuses a job never leaves by a dispatch or a callback outcome. A
// callback without an eventId for a job in one of them is a duplicate, except
// for a cancelled job, whose callbacks are stored and discarded.
export const TERMINAL_JOB_STATUSES = Object.freeze([
    JOB_STATUS.COMPLETED,
    JOB_STATUS.FAILED,
    JOB_STATUS.SKIPPED,
    JOB_STATUS.EXPIRED,
    JOB_STATUS.CLOSED,
    JOB_STATUS.CANCELLED,
]);

const TERMINAL_JOB_STATUS_SET = new Set(TERMINAL_JOB_STATUSES);

/** Whether a job status is terminal (TERMINAL_JOB_STATUSES). */
export function isTerminalJobStatus(status) {
    return TERMINAL_JOB_STATUS_SET.has(status);
}

// What a hook job processed (#946): the student response of
// student-response-submitted, or the chat message of chat-message-received.
// The dispatch context names it as `source: { kind, id }`.
export const JOB_SOURCE_KIND = Object.freeze({
    RESPONSE:     "response",
    CHAT_MESSAGE: "chat_message",
});

const JOB_SOURCE_KINDS = new Set(Object.values(JOB_SOURCE_KIND));

/**
 * The `{ kind, id }` a job records for `source`, or null when it names no
 * known kind and positive integer id: a job records a whole source or none.
 */
export function normalizeJobSource(source) {
    const kind = source?.kind;
    const id = Number(source?.id);
    if (!JOB_SOURCE_KINDS.has(kind) || !Number.isSafeInteger(id) || id <= 0) {
        return null;
    }
    return { kind, id };
}

// The source of a job row, or null: its `response_id` or `chat_message_id`
// (V56, #1376).
export function jobSourceOfRow(row) {
    const responseId = Number(row?.response_id);
    if (Number.isSafeInteger(responseId) && responseId > 0) {
        return { kind: JOB_SOURCE_KIND.RESPONSE, id: responseId };
    }
    const chatMessageId = Number(row?.chat_message_id);
    if (Number.isSafeInteger(chatMessageId) && chatMessageId > 0) {
        return { kind: JOB_SOURCE_KIND.CHAT_MESSAGE, id: chatMessageId };
    }
    return null;
}

function positiveIdOrNull(value) {
    const id = Number(value);
    return value !== null && value !== undefined && Number.isSafeInteger(id) && id > 0
        ? id
        : null;
}

/**
 * The references of the generic model a job records (V56, epic #1364, #1376):
 * the item instance, response, chat message and chat room a hook context
 * names, each a foreign key, or null. A v2 `source` names the response or
 * the message too, so either gives `response_id` or `chat_message_id`.
 *
 * @param {Object} references - `{ itemInstanceId, responseId,
 *     chatMessageId, chatRoomId, source }`, as a hook context carries them.
 * @returns {{ itemInstanceId: number|null, responseId: number|null,
 *     chatMessageId: number|null, chatRoomId: number|null }}
 */
export function jobReferences({
    itemInstanceId = null,
    responseId = null,
    chatMessageId = null,
    chatRoomId = null,
    source = null,
} = {}) {
    const jobSource = normalizeJobSource(source);
    return {
        itemInstanceId: positiveIdOrNull(itemInstanceId),
        responseId:     positiveIdOrNull(responseId)
            ?? (jobSource?.kind === JOB_SOURCE_KIND.RESPONSE ? jobSource.id : null),
        chatMessageId: positiveIdOrNull(chatMessageId)
            ?? (jobSource?.kind === JOB_SOURCE_KIND.CHAT_MESSAGE ? jobSource.id : null),
        chatRoomId: positiveIdOrNull(chatRoomId),
    };
}

export function isRoomJob(job) {
    return job?.kind === JOB_KIND.ROOM;
}

let _pool = null;

function getPool() {
    if (!_pool) {
        _pool = new Pool({ connectionString: dbconnString });
    }
    return _pool;
}

export async function poolQuery(sql, params = []) {
    const result = await getPool().query(sql, params);
    return result.rows;
}

export class ExternalServiceJobsService {
    constructor({ dbQuery } = {}) {
        this._db = dbQuery || poolQuery;
    }

    // `id` lets the caller choose the job id in advance, for work it has
    // already reserved under that id; without it the database generates one.
    //
    // The job records where the hook happened (session, phase, group, user)
    // and what it processed, as the foreign keys of the generic model
    // (jobReferences(), V56, #1376). A `source` gives its `response_id` or
    // `chat_message_id`.
    async createJob({
        id              = null,
        serviceId,
        hookName,
        sessionId       = null,
        phaseId         = null,
        groupId         = null,
        userId          = null,
        itemInstanceId  = null,
        responseId      = null,
        chatMessageId   = null,
        chatRoomId      = null,
        source          = null,
        outboundPayload = null,
    }) {
        const references = jobReferences({
            itemInstanceId, responseId, chatMessageId, chatRoomId, source,
        });
        const rows = await this._db(
            `INSERT INTO external_service_jobs
                 (id, service_id, hook_name, status,
                  session_id, phase_id, group_id, user_id,
                  outbound_payload,
                  item_instance_id, response_id, chat_message_id, chat_room_id)
             VALUES (COALESCE($9::uuid, gen_random_uuid()),
                     $1, $2, $3, $4, $5, $6, $7, $8, $10, $11, $12, $13)
             RETURNING id, service_id, hook_name, status,
                       session_id, phase_id, group_id, user_id,
                       item_instance_id, response_id, chat_message_id, chat_room_id,
                       created_at`,
            [
                serviceId, hookName, JOB_STATUS.PENDING,
                sessionId, phaseId, groupId, userId,
                outboundPayload, id,
                references.itemInstanceId, references.responseId,
                references.chatMessageId, references.chatRoomId,
            ]
        );
        return rows[0] || null;
    }

    // A cancelled job keeps its status (epic #1414): a dispatch or an outcome
    // that finishes after a phase restart cancelled its job changes nothing.
    // Resolves to whether the job was updated: false when it is cancelled
    // (or does not exist), which the registry treats as a discarded outcome.
    async updateJobStatus(jobId, status, { dispatchedAt, completedAt } = {}) {
        const clauses = ["status = $2", "updated_at = now()"];
        const params  = [jobId, status, JOB_STATUS.CANCELLED];

        if (dispatchedAt !== undefined) {
            params.push(dispatchedAt);
            clauses.push(`dispatched_at = $${params.length}`);
        }
        if (completedAt !== undefined) {
            params.push(completedAt);
            clauses.push(`completed_at = $${params.length}`);
        }

        const rows = await this._db(
            `UPDATE external_service_jobs
             SET ${clauses.join(", ")}
             WHERE id = $1 AND status <> $3
             RETURNING id`,
            params
        );
        return Array.isArray(rows) && rows.length > 0;
    }

    // Whether a phase restart superseded `itemInstanceId` or closed
    // `chatRoomId` (epic #1414, #1430), read with both rows locked FOR SHARE:
    // a restart that is superseding the instance or closing the room is
    // waited for, and its commit is seen. Either id may be null; an unknown
    // one is neither superseded nor closed.
    async readReplacedReferences({ itemInstanceId = null, chatRoomId = null } = {}) {
        const rows = await this._db(
            `WITH instance AS (
                 SELECT superseded_at IS NOT NULL AS superseded
                 FROM item_instances
                 WHERE id = $1::integer
                 FOR SHARE
             ),
             room AS (
                 SELECT closed_at IS NOT NULL AS closed
                 FROM chat_rooms
                 WHERE id = $2::integer
                 FOR SHARE
             )
             SELECT COALESCE((SELECT superseded FROM instance), false)
                        AS item_instance_superseded,
                    COALESCE((SELECT closed FROM room), false) AS chat_room_closed`,
            [itemInstanceId, chatRoomId]
        );
        const row = Array.isArray(rows) ? rows[0] : null;
        return {
            itemInstanceSuperseded: row?.item_instance_superseded === true,
            chatRoomClosed:         row?.chat_room_closed === true,
        };
    }

    // Stores what the AI service reported when the job instantiated it (#737).
    async recordInstantiationReport(jobId, report) {
        await this._db(
            `UPDATE external_service_jobs
             SET instantiation_report = $2::jsonb, updated_at = now()
             WHERE id = $1`,
            [jobId, JSON.stringify(report)]
        );
    }

    async recordProviderReference(jobId, providerReference) {
        await this._db(
            `UPDATE external_service_jobs
             SET provider_reference = $2, updated_at = now()
             WHERE id = $1`,
            [jobId, providerReference]
        );
    }

    async createResult({
        correlationId = null,
        serviceId,
        hookName      = "callback-received",
        rawPayload,
        eventId       = null,
        sessionId     = null,
        phaseId       = null,
        groupId       = null,
        userId        = null,
    }) {
        let jobId        = null;
        let jobStatus    = null;
        let jobContext   = null;
        let correlatesOtherService = false;
        let references   = jobReferences();
        let resultStatus = RESULT_STATUS.UNKNOWN_CORRELATION;

        if (correlationId) {
            // Whether a phase restart superseded the job's item instance or
            // closed its chat room (epic #1414): its callbacks are discarded.
            const matchRows = await this._db(
                `SELECT id, status, session_id, phase_id, group_id, user_id, kind,
                        item_instance_id, response_id, chat_message_id, chat_room_id,
                        EXISTS (
                            SELECT 1 FROM item_instances AS ii
                            WHERE ii.id = external_service_jobs.item_instance_id
                              AND ii.superseded_at IS NOT NULL
                        ) AS item_instance_superseded,
                        EXISTS (
                            SELECT 1 FROM chat_rooms AS cr
                            WHERE cr.id = external_service_jobs.chat_room_id
                              AND cr.closed_at IS NOT NULL
                        ) AS chat_room_closed
                 FROM external_service_jobs
                 WHERE id::text = $1 AND service_id = $2`,
                [correlationId, serviceId]
            );
            if (matchRows.length === 0) {
                // A correlation id that names another service's job is
                // refused by the registry; an unknown one may be a proactive
                // callback (#815).
                const otherRows = await this._db(
                    "SELECT 1 FROM external_service_jobs WHERE id::text = $1",
                    [correlationId]
                );
                correlatesOtherService = otherRows.length > 0;
            }
            if (matchRows.length > 0) {
                const job    = matchRows[0];
                jobId        = job.id;
                jobStatus    = job.status;
                resultStatus = RESULT_STATUS.CALLBACK_RECEIVED;
                // The trusted destination of the callback: what the job was
                // dispatched for, never what the payload claims (#815).
                // The references of the generic model (V56, #1376) the
                // result copies from its job.
                references   = jobReferences({
                    itemInstanceId: job.item_instance_id,
                    responseId:     job.response_id,
                    chatMessageId:  job.chat_message_id,
                    chatRoomId:     job.chat_room_id,
                });
                jobContext   = Object.freeze({
                    id:                     job.id,
                    sessionId:              job.session_id  ?? null,
                    phaseId:                job.phase_id    ?? null,
                    groupId:                job.group_id    ?? null,
                    userId:                 job.user_id     ?? null,
                    ...references,
                    kind:                   job.kind        ?? JOB_KIND.HOOK,
                    status:                 job.status,
                    // What the job processed (#946), or null.
                    source:                 jobSourceOfRow(job),
                    // A phase restart replaced the job's item or room
                    // (epic #1414).
                    itemInstanceSuperseded: job.item_instance_superseded === true,
                    chatRoomClosed:         job.chat_room_closed === true,
                });
                // Propagate job context to result when caller did not provide it.
                sessionId    = sessionId  ?? job.session_id;
                phaseId      = phaseId    ?? job.phase_id;
                groupId      = groupId    ?? job.group_id;
                userId       = userId     ?? job.user_id;
            }
        }

        // Every callback is recorded unconsumed (#815). Receipt writes nothing
        // else: the job is only advanced when the result is claimed. The
        // result reads its references from its job (#1376).
        const rows = await this._db(
            `INSERT INTO external_service_results
                 (job_id, correlation_id, service_id, hook_name, status,
                  session_id, phase_id, group_id, user_id,
                  raw_payload, event_id,
                  item_instance_id, response_id, chat_message_id, chat_room_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             ON CONFLICT (service_id, event_id) WHERE event_id IS NOT NULL
             DO NOTHING
             RETURNING id, job_id, correlation_id, service_id, hook_name,
                       status, received_at`,
            [
                jobId, correlationId, serviceId, hookName, RESULT_STATUS.PENDING,
                sessionId, phaseId, groupId, userId,
                rawPayload ?? {}, eventId,
                references.itemInstanceId, references.responseId,
                references.chatMessageId, references.chatRoomId,
            ]
        );

        let result = rows[0] || null;

        // Empty result with a provided eventId means (service_id, event_id)
        // already exists. A consumed one is a duplicate, as before. An
        // unconsumed one (an earlier attempt was refused before any handler
        // ran, or failed before it could consume it) is processed again, with
        // this attempt's correlation; claimResult() lets only one attempt
        // through.
        if (rows.length === 0 && eventId !== null) {
            const existing = await this._db(
                `SELECT id, job_id, correlation_id, service_id, hook_name, status, received_at
                 FROM external_service_results
                 WHERE service_id = $1 AND event_id = $2`,
                [serviceId, eventId]
            );
            const stored = existing[0] || null;
            if (!stored || stored.status !== RESULT_STATUS.PENDING) {
                if (stored) {
                    stored.is_duplicate = true;
                }
                return stored;
            }
            result = { ...stored, job_id: jobId, correlation_id: correlationId, is_retry: true };
        }

        if (result && jobContext) {
            result.job = jobContext;
        }
        if (result && correlatesOtherService) {
            result.correlates_other_service = true;
        }

        if (result && jobStatus !== null) {
            result.job_prior_status = jobStatus;
            // When eventId is absent, fall back to terminal-state replay protection so
            // existing integrations that omit eventId retain the same dedup behavior
            // they had before this feature was introduced. A room job is never
            // completed by a callback, and a closed one is refused, not
            // dropped (#833). A cancelled job's callbacks are each stored and
            // discarded (epic #1414), never dropped unrecorded.
            if (eventId === null && !isRoomJob(jobContext)) {
                result.is_duplicate = jobStatus !== JOB_STATUS.CANCELLED
                    && isTerminalJobStatus(jobStatus);
            }
        }

        return result;
    }

    /**
     * Consumes a received result right before its handlers run (#815): one
     * atomic UPDATE that only matches while the result is still pending, so
     * of several attempts at the same event exactly one claims it (Postgres
     * re-checks the condition after a concurrent claim commits). The claim
     * records the attempt's correlation, and then advances a non-terminal job
     * to callback-received.
     *
     * Delivery is at most once from here on: a crash after the claim leaves the
     * event consumed.
     *
     * @param {object} result  From createResult().
     * A room job (#833) is never advanced: it stays open for the room's next
     * callbacks. Its claim also requires the job to be still live, in the same
     * statement, so a callback authorized just before the phase ended runs no
     * handler once the job is closed.
     *
     * @returns {Promise<object|null>} The claimed row, or null when another
     *          attempt consumed it first. Rejects when the claim cannot be
     *          written; the result then stays pending. Rejects with a 409
     *          (`callback_room_job_closed`) when the result is still pending
     *          because its room job was closed meanwhile.
     */
    async claimResult(result) {
        const status = result.job_id
            ? RESULT_STATUS.CALLBACK_RECEIVED
            : RESULT_STATUS.UNKNOWN_CORRELATION;
        const roomJobId = result.job_id && isRoomJob(result.job) ? result.job_id : null;
        const params = [result.id, status, result.job_id ?? null, result.correlation_id ?? null,
            RESULT_STATUS.PENDING];
        const rows = roomJobId
            ? await this._db(
                `UPDATE external_service_results
                 SET status = $2, job_id = $3, correlation_id = $4
                 WHERE id = $1 AND status = $5
                   AND EXISTS (
                       SELECT 1 FROM external_service_jobs
                       WHERE id = $3 AND kind = $6 AND status = ANY($7::text[])
                   )
                 RETURNING id, job_id, correlation_id, service_id, hook_name,
                           status, received_at`,
                [...params, JOB_KIND.ROOM, LIVE_ROOM_JOB_STATUSES]
            )
            : await this._db(
                `UPDATE external_service_results
                 SET status = $2, job_id = $3, correlation_id = $4
                 WHERE id = $1 AND status = $5
                 RETURNING id, job_id, correlation_id, service_id, hook_name,
                           status, received_at`,
                params
            );
        const claimed = rows[0] || null;

        if (!claimed && roomJobId) {
            const current = await this._db(
                "SELECT status FROM external_service_results WHERE id = $1",
                [result.id]
            );
            if (current[0]?.status === RESULT_STATUS.PENDING) {
                throw Object.assign(
                    new Error(`The room job of the callback for ${result.service_id} is closed.`),
                    { statusCode: 409, code: "callback_room_job_closed" }
                );
            }
        }

        // Only advance a non-terminal hook job to callback-received, and only
        // while it is still not terminal: a phase restart may have cancelled
        // it since it was read. The event is already consumed, so a failure
        // here is only logged.
        if (claimed && result.job_id && !roomJobId
            && !isTerminalJobStatus(result.job_prior_status)) {
            await this._db(
                `UPDATE external_service_jobs
                 SET status = $2, updated_at = now()
                 WHERE id = $1 AND status <> ALL($3::text[])`,
                [result.job_id, JOB_STATUS.CALLBACK_RECEIVED, TERMINAL_JOB_STATUSES]
            ).catch(error => console.error(
                "[external-services] Could not advance the job of a claimed callback.", error));
        }

        return claimed;
    }

    /**
     * Consumes a received result without running any handler (epic #1414):
     * the callback of a cancelled job, or of a job whose item instance a phase
     * restart superseded or whose chat room it closed. Like claimResult(), one
     * UPDATE that only matches while the result is still pending, so exactly
     * one attempt at an event consumes it; unlike it, the job is never
     * touched and a closed room job does not refuse it. The result becomes
     * `completed` (the only fitting status `external_service_results`
     * allows; its handling is finished) and records `adapterResult`, the
     * discard (discardedAdapterResult()), with `processed_at`.
     *
     * @param {object} result - From createResult().
     * @param {object} adapterResult - What the result records.
     * @returns {Promise<object|null>} The consumed row, or null when another
     *     attempt consumed it first. Rejects when it cannot be written; the
     *     result then stays pending.
     */
    async discardResult(result, adapterResult) {
        const rows = await this._db(
            `UPDATE external_service_results
             SET status = $2, job_id = $3, correlation_id = $4,
                 adapter_result = $6::jsonb, processed_at = now()
             WHERE id = $1 AND status = $5
             RETURNING id, job_id, correlation_id, service_id, hook_name,
                       status, received_at`,
            [
                result.id, RESULT_STATUS.COMPLETED, result.job_id ?? null,
                result.correlation_id ?? null, RESULT_STATUS.PENDING,
                JSON.stringify(adapterResult),
            ]
        );
        return rows[0] || null;
    }

    async updateResult(resultId, {
        status,
        sanitizedPayload = undefined,
        adapterResult    = undefined,
    }) {
        const clauses = ["status = $2", "processed_at = now()"];
        const params  = [resultId, status];

        if (sanitizedPayload !== undefined) {
            params.push(sanitizedPayload);
            clauses.push(`sanitized_payload = $${params.length}`);
        }
        if (adapterResult !== undefined) {
            params.push(adapterResult);
            clauses.push(`adapter_result = $${params.length}`);
        }

        await this._db(
            `UPDATE external_service_results
             SET ${clauses.join(", ")}
             WHERE id = $1`,
            params
        );
    }
}

export const externalServiceJobsService = new ExternalServiceJobsService();
