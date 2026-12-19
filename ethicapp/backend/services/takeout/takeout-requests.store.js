import { LeasedRequestStore } from "../leased-queue/leased-request-store.js";
import { PACKAGE_RETENTION_MS } from "./takeout-retention.js";

/**
 * Access to takeout_requests (V52, #1299): a teacher's requests for a
 * takeout package. The takeout controller records them and reads their
 * status; the takeout processor claims the due ones with the lease of
 * LeasedRequestStore and records each build's outcome.
 *
 * Statuses: `requested` (waiting), `processing` (claimed; due again when its
 * lease ends), `ready` (downloadable until expires_at), `failed` (with an
 * upper-case error_code) and `expired` (past expires_at or replaced by a
 * newer request; file_path stays set until the file is deleted).
 *
 * Every read and write of the controller is scoped to the session's user id.
 * The only request id that comes from a client, the download's, is always
 * read together with that user id (findDownloadable, recordDownload).
 *
 * source_base_url (V53, #1302) is the origin the teacher reached the
 * installation at when asking; the package names it as its source.
 */

export const TAKEOUT_STATUS = Object.freeze({
    REQUESTED:  "requested",
    PROCESSING: "processing",
    READY:      "ready",
    FAILED:     "failed",
    EXPIRED:    "expired",
});

export const TAKEOUT_REQUEST_COLUMNS = Object.freeze([
    "id", "user_id", "status", "attempts", "next_attempt_at", "last_attempt_at", "file_path",
    "size_bytes", "error_code", "requested_at", "ready_at", "expires_at", "downloaded_at",
    "source_base_url",
]);

const COLUMNS = TAKEOUT_REQUEST_COLUMNS.join(", ");

function toRequest(row) {
    return {
        id:            row.id,
        userId:        Number(row.user_id),
        status:        row.status,
        attempts:      Number(row.attempts),
        nextAttemptAt: row.next_attempt_at ?? null,
        lastAttemptAt: row.last_attempt_at ?? null,
        filePath:      row.file_path ?? null,
        sizeBytes:     row.size_bytes == null ? null : Number(row.size_bytes),
        errorCode:     row.error_code ?? null,
        requestedAt:   row.requested_at ?? null,
        readyAt:       row.ready_at ?? null,
        expiresAt:     row.expires_at ?? null,
        downloadedAt:  row.downloaded_at ?? null,
        sourceBaseUrl: row.source_base_url ?? null,
    };
}

// Records a request unless one is in progress, which it returns instead. A
// new request marks the user's ready package expired: it replaces it. Two
// concurrent calls both miss the other's uncommitted row; the partial unique
// index makes the second insert do nothing, and createOrGetInProgress reads
// again.
export const CREATE_OR_GET_IN_PROGRESS_SQL = `
    WITH in_progress AS (
        SELECT ${COLUMNS}, FALSE AS created
        FROM takeout_requests
        WHERE user_id = $1
          AND status IN ('requested', 'processing')
    ),
    replaced AS (
        UPDATE takeout_requests
        SET status = 'expired'
        WHERE user_id = $1
          AND status = 'ready'
          AND NOT EXISTS (SELECT 1 FROM in_progress)
    ),
    inserted AS (
        INSERT INTO takeout_requests (user_id, source_base_url)
        SELECT $1, $2::text
        WHERE NOT EXISTS (SELECT 1 FROM in_progress)
        ON CONFLICT DO NOTHING
        RETURNING ${COLUMNS}, TRUE AS created
    )
    SELECT * FROM inserted
    UNION ALL
    SELECT * FROM in_progress
`;

export const LATEST_FOR_USER_SQL = `
    SELECT ${COLUMNS}
    FROM takeout_requests
    WHERE user_id = $1
    ORDER BY requested_at DESC, id DESC
    LIMIT 1
`;

// A ready package of the user, within its download period. Both the user and
// the request id select it: another user's id finds nothing.
export const FIND_DOWNLOADABLE_SQL = `
    SELECT ${COLUMNS}
    FROM takeout_requests
    WHERE id = $2
      AND user_id = $1
      AND status = 'ready'
      AND expires_at > now()
`;

export const RECORD_DOWNLOAD_SQL = `
    UPDATE takeout_requests
    SET downloaded_at = now()
    WHERE id = $2
      AND user_id = $1
      AND status = 'ready'
      AND expires_at > now()
    RETURNING id
`;

export const FIND_FILE_OWNERS_SQL = `
    SELECT id, user_id, status, file_path, next_attempt_at > now() AS lease_live
    FROM takeout_requests
    WHERE id = ANY($1::uuid[])
       OR (user_id = ANY($2::integer[]) AND status IN ('requested', 'processing'))
`;

const CREATE_ATTEMPTS = 3;

// The leased queue's statuses: a claim moves a request from requested to
// processing, and a retry back to requested.
const LEASE_STATUSES = Object.freeze({
    pending: TAKEOUT_STATUS.REQUESTED,
    claimed: TAKEOUT_STATUS.PROCESSING,
    failed:  TAKEOUT_STATUS.FAILED,
});

const COMPLETED_STATUSES = Object.freeze([
    TAKEOUT_STATUS.READY,
    TAKEOUT_STATUS.FAILED,
    TAKEOUT_STATUS.EXPIRED,
]);

export class TakeoutRequestsStore extends LeasedRequestStore {
    /**
     * @param {Object} [options]
     * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
     *     Runs one statement and resolves to its rows.
     * @param {number} [options.retentionMs] - How long a ready package stays
     *     downloadable.
     */
    constructor({ dbQuery, retentionMs = PACKAGE_RETENTION_MS } = {}) {
        super({
            table:             "takeout_requests",
            columns:           TAKEOUT_REQUEST_COLUMNS,
            toRequest,
            listOrder:         "requested_at",
            completedStatuses: COMPLETED_STATUSES,
            statuses:          LEASE_STATUSES,
            errorColumn:       "error_code",
            dbQuery,
        });
        this._retentionMs = retentionMs;
    }

    /**
     * The user's request in progress, or a new one.
     * @param {number} userId
     * @param {Object} [options]
     * @param {string|null} [options.sourceBaseUrl] - The origin the teacher
     *     reached the installation at, recorded with a new request only.
     * @returns {Promise<{ request: object, created: boolean }>}
     */
    async createOrGetInProgress(userId, { sourceBaseUrl = null } = {}) {
        for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt += 1) {
            const rows = await this._db(CREATE_OR_GET_IN_PROGRESS_SQL, [userId, sourceBaseUrl]);
            if (rows.length > 0) {
                return { request: toRequest(rows[0]), created: rows[0].created === true };
            }
        }
        throw new Error("Could not record or read the takeout request in progress.");
    }

    /**
     * The user's latest request, or null.
     * @param {number} userId
     */
    async findLatestForUser(userId) {
        const rows = await this._db(LATEST_FOR_USER_SQL, [userId]);
        return rows.length > 0 ? toRequest(rows[0]) : null;
    }

    /**
     * The user's package `requestId`, if it is ready and within its download
     * period; otherwise null.
     * @param {number} userId
     * @param {string} requestId - A UUID; the caller checks its form.
     */
    async findDownloadable(userId, requestId) {
        const rows = await this._db(FIND_DOWNLOADABLE_SQL, [userId, requestId]);
        return rows.length > 0 ? toRequest(rows[0]) : null;
    }

    /**
     * Records that the user downloaded their package `requestId`.
     * @returns {Promise<boolean>} Whether the package was still downloadable.
     */
    async recordDownload(userId, requestId) {
        const rows = await this._db(RECORD_DOWNLOAD_SQL, [userId, requestId]);
        return rows.length > 0;
    }

    /**
     * The package is built: the request becomes ready, downloadable for the
     * retention period from now.
     * @param {string} requestId
     * @param {{ filePath: string, sizeBytes: number }} result
     * @returns {Promise<boolean>} Whether the request was still in progress
     *     (false when it was deleted with its account, for example).
     */
    async markDone(requestId, { filePath, sizeBytes } = {}) {
        const rows = await this._db(
            `UPDATE takeout_requests
             SET status = 'ready',
                 attempts = attempts + 1,
                 error_code = NULL,
                 file_path = $2,
                 size_bytes = $3,
                 ready_at = now(),
                 expires_at = now() + ($4::bigint * interval '1 millisecond')
             WHERE id = $1
               AND status IN ('requested', 'processing')
             RETURNING id`,
            [requestId, filePath, sizeBytes, this._retentionMs]
        );
        return rows.length > 0;
    }

    // Takeout requests have no `skipped` outcome; markDone records a build.
    async markCompleted() {
        throw new Error("Takeout requests are completed with markDone.");
    }

    /**
     * Marks expired the ready packages whose download period has ended.
     * @returns {Promise<number>} How many.
     */
    async expireDuePackages() {
        const rows = await this._db(
            `UPDATE takeout_requests
             SET status = 'expired'
             WHERE status = 'ready'
               AND expires_at <= now()
             RETURNING id`,
            []
        );
        return rows.length;
    }

    /**
     * Expired requests whose file is still to be deleted.
     * @param {{ limit: number }} options
     */
    async listExpiredWithFile({ limit }) {
        const rows = await this._db(
            `SELECT ${COLUMNS}
             FROM takeout_requests
             WHERE status = 'expired'
               AND file_path IS NOT NULL
             ORDER BY expires_at NULLS FIRST, id
             LIMIT $1`,
            [limit]
        );
        return rows.map(toRequest);
    }

    /**
     * What the orphaned file sweep needs to know: the requests that files
     * under takeouts/ are named after, and the requests in progress of the
     * users whose folders it looks at. Each with its owner, status, stored
     * file path, and whether its claim's lease is still running. Ids with
     * no row are simply missing from the result.
     * @param {string[]} requestIds - UUIDs in lower case.
     * @param {number[]} [userIds]
     * @returns {Promise<Array<{ id: string, userId: number, status: string,
     *     filePath: string|null, leaseLive: boolean }>>}
     */
    async findFileOwners(requestIds, userIds = []) {
        if (requestIds.length === 0 && userIds.length === 0) {
            return [];
        }
        const rows = await this._db(FIND_FILE_OWNERS_SQL, [requestIds, userIds]);
        return rows.map(row => ({
            id:        row.id,
            userId:    Number(row.user_id),
            status:    row.status,
            filePath:  row.file_path ?? null,
            leaseLive: row.lease_live === true,
        }));
    }

    // The expired request's file is deleted.
    async clearFilePath(requestId) {
        await this._db(
            `UPDATE takeout_requests
             SET file_path = NULL
             WHERE id = $1
               AND status = 'expired'`,
            [requestId]
        );
    }
}

export const takeoutRequestsStore = new TakeoutRequestsStore();
