import { poolQuery } from "../external-service-jobs.service.js";

/**
 * Access to a table of background requests that ethicapp claims with a
 * lease (#876, #877): user_erasure_requests (V31) and
 * upload_deletion_requests (V32). Both have the columns `id`, `user_id`,
 * `status`, `attempts`, `next_attempt_at`, `last_attempt_at`, `last_error`,
 * `requested_at` and `completed_at`, and the statuses `pending` (waiting for
 * next_attempt_at; attempts > 0 means it is being retried), `done` and
 * `failed` (a retry cannot fix it; only an administrator's retry sets it back
 * to pending). `last_error` holds an upper-case code, never a message.
 *
 * Subclasses name the table, the columns they read and how a row becomes a
 * request. A table with a lifecycle of its own (takeout_requests, V52) also
 * names its statuses and its error column: a claim may then move a request
 * from its pending status to a claimed one, and an outcome or a lease that
 * ends applies to both.
 */

const IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]*$/;

export const DEFAULT_REQUEST_STATUSES = Object.freeze({
    pending: "pending",
    claimed: "pending",
    failed:  "failed",
});

// `status = 'a'` or `status IN ('a', 'b')`, for statuses already checked
// against IDENTIFIER_PATTERN.
function statusCondition(statuses) {
    const literals = [...new Set(statuses)].map(status => `'${status}'`);
    return literals.length === 1
        ? `status = ${literals[0]}`
        : `status IN (${literals.join(", ")})`;
}

export const COMMON_REQUEST_COLUMNS = Object.freeze([
    "id", "user_id", "status", "attempts", "next_attempt_at", "last_attempt_at", "last_error",
    "requested_at", "completed_at",
]);

/**
 * The fields every request has, from its row.
 * @param {object} row
 */
export function commonRequestFields(row) {
    return {
        id:            Number(row.id),
        userId:        Number(row.user_id),
        status:        row.status,
        attempts:      Number(row.attempts),
        nextAttemptAt: row.next_attempt_at ?? null,
        lastAttemptAt: row.last_attempt_at ?? null,
        lastError:     row.last_error ?? null,
        requestedAt:   row.requested_at ?? null,
        completedAt:   row.completed_at ?? null,
    };
}

export class LeasedRequestStore {
    /**
     * @param {Object} options
     * @param {string} options.table - The table (a plain identifier).
     * @param {string[]} options.columns - Columns read for a request.
     * @param {(row: object) => object} options.toRequest
     * @param {string} [options.listOrder] - ORDER BY of listForUser.
     * @param {string[]} [options.completedStatuses] - Statuses a retry
     *     leaves alone.
     * @param {string|null} [options.notBeforeColumn] - A column holding the
     *     earliest time a request may be attempted, apart from its backoff:
     *     no claim takes the request before it, and no retry moves it.
     * @param {{ pending?: string, claimed?: string, failed?: string }} [options.statuses]
     *     The status of a request waiting for an attempt, the one a claim
     *     sets (the same by default) and the one of a failure a retry
     *     cannot fix. A request in either of the first two is in progress.
     * @param {string} [options.errorColumn] - The column of the error code.
     * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
     *     Runs one statement and resolves to its rows.
     */
    constructor({
        table,
        columns,
        toRequest,
        listOrder = "id",
        completedStatuses = ["done"],
        notBeforeColumn = null,
        statuses = {},
        errorColumn = "last_error",
        dbQuery,
    }) {
        const requestStatuses = { ...DEFAULT_REQUEST_STATUSES, ...statuses };
        if (!statuses.claimed) {
            requestStatuses.claimed = requestStatuses.pending;
        }
        const identifiers = [
            table, ...columns, ...listOrder.split(/\s*,\s*/), errorColumn,
            ...Object.values(requestStatuses),
        ];
        if (notBeforeColumn !== null) {
            identifiers.push(notBeforeColumn);
        }
        for (const identifier of identifiers) {
            if (!IDENTIFIER_PATTERN.test(identifier)) {
                throw new TypeError(`Invalid identifier: ${identifier}`);
            }
        }

        this._table = table;
        this._columns = columns.join(", ");
        this._toRequest = toRequest;
        this._listOrder = listOrder;
        this._completedStatuses = [...completedStatuses];
        this._dueCondition = notBeforeColumn
            ? `next_attempt_at <= now() AND ${notBeforeColumn} <= now()`
            : "next_attempt_at <= now()";
        this._retryAttemptAt = notBeforeColumn ? `GREATEST(now(), ${notBeforeColumn})` : "now()";
        this._statuses = Object.freeze(requestStatuses);
        this._errorColumn = errorColumn;
        this._inProgressCondition = statusCondition([
            requestStatuses.pending,
            requestStatuses.claimed,
        ]);
        this._db = dbQuery || poolQuery;
    }

    /**
     * Claims up to `limit` due pending requests, oldest due first, optionally
     * of one user. A claim is a lease: it moves next_attempt_at `leaseMs`
     * ahead, so no other process takes the request while it is attempted,
     * and a process that dies mid-attempt leaves it due again once the lease
     * ends. Concurrent claims skip each other's rows (SKIP LOCKED). A table
     * with a claimed status takes a claimed request again in the same way.
     * @returns {Promise<object[]>} The claimed requests.
     */
    async claimDue({ limit, leaseMs, userId = null }) {
        const rows = await this._db(
            `UPDATE ${this._table}
             SET status = '${this._statuses.claimed}',
                 next_attempt_at = now() + ($2::bigint * interval '1 millisecond'),
                 last_attempt_at = now()
             WHERE id IN (
                 SELECT id
                 FROM ${this._table}
                 WHERE ${this._inProgressCondition}
                   AND ${this._dueCondition}
                   AND ($3::integer IS NULL OR user_id = $3::integer)
                 ORDER BY next_attempt_at, id
                 LIMIT $1
                 FOR UPDATE SKIP LOCKED
             )
             RETURNING ${this._columns}`,
            [limit, leaseMs, userId]
        );
        return rows.map(this._toRequest);
    }

    // The request is complete, with `status` (`done` unless the subclass
    // has another completed status) and an optional code.
    async markCompleted(requestId, status = "done", code = null) {
        await this._db(
            `UPDATE ${this._table}
             SET status = $2,
                 attempts = attempts + 1,
                 ${this._errorColumn} = $3,
                 completed_at = now()
             WHERE id = $1
               AND ${this._inProgressCondition}`,
            [requestId, status, code]
        );
    }

    async markDone(requestId) {
        await this.markCompleted(requestId, "done");
    }

    // The attempt failed and may succeed later: next attempt in `delayMs`,
    // waiting in the pending status.
    async markRetry(requestId, errorCode, delayMs) {
        await this._db(
            `UPDATE ${this._table}
             SET status = '${this._statuses.pending}',
                 attempts = attempts + 1,
                 ${this._errorColumn} = $2,
                 next_attempt_at = now() + ($3::bigint * interval '1 millisecond')
             WHERE id = $1
               AND ${this._inProgressCondition}`,
            [requestId, errorCode, delayMs]
        );
    }

    // The attempt failed in a way a retry cannot fix.
    async markFailed(requestId, errorCode) {
        await this._db(
            `UPDATE ${this._table}
             SET status = '${this._statuses.failed}',
                 attempts = attempts + 1,
                 ${this._errorColumn} = $2
             WHERE id = $1
               AND ${this._inProgressCondition}`,
            [requestId, errorCode]
        );
    }

    // The requests of one user.
    async listForUser(userId) {
        const rows = await this._db(
            `SELECT ${this._columns}
             FROM ${this._table}
             WHERE user_id = $1
             ORDER BY ${this._listOrder}`,
            [userId]
        );
        return rows.map(this._toRequest);
    }

    /**
     * An administrator's retry: every request of the user that is not
     * complete becomes pending and due now, or at its not-before time if
     * that is later, with a fresh backoff (attempts = 0). The last error is
     * kept until the next attempt.
     * @returns {Promise<number>} How many requests were reset.
     */
    async resetForRetry(userId) {
        const rows = await this._db(
            `UPDATE ${this._table}
             SET status = '${this._statuses.pending}',
                 attempts = 0,
                 next_attempt_at = ${this._retryAttemptAt}
             WHERE user_id = $1
               AND status <> ALL($2::text[])
             RETURNING id`,
            [userId, this._completedStatuses]
        );
        return rows.length;
    }
}
