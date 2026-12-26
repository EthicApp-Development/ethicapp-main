import { LeasedRequestStore } from "../leased-queue/leased-request-store.js";
import { IMPORT_RECORD_RETENTION_MS } from "./import-retention.js";

/**
 * Access to takeout_imports (V62, #1461): a teacher's imports of a takeout
 * package. The upload records an import once its package is stored; the
 * import processor claims the due ones with the lease of LeasedRequestStore,
 * writes their progress and records each outcome.
 *
 * Statuses: `uploaded` (waiting), `processing` (claimed; due again when its
 * lease ends), `completed` (with its summary) and `failed` (with an
 * upper-case error_code and, when the failure belongs to one package entry,
 * error_entry_path). file_path stays set until the package file is deleted,
 * which happens when the import ends.
 *
 * Every read of a teacher's imports is scoped to the session's user id.
 */

export const TAKEOUT_IMPORT_STATUS = Object.freeze({
    UPLOADED:   "uploaded",
    PROCESSING: "processing",
    COMPLETED:  "completed",
    FAILED:     "failed",
});

// The stages of an import, in the order they run (V62's
// takeout_imports_stage_check). A progress write never moves the stage back.
export const TAKEOUT_IMPORT_STAGES = Object.freeze(["validating", "cases", "designs", "finishing"]);

export const TAKEOUT_IMPORT_COLUMNS = Object.freeze([
    "id", "user_id", "status", "attempts", "next_attempt_at", "last_attempt_at", "file_path",
    "size_bytes", "stage", "processed_items", "total_items", "error_code", "error_entry_path",
    "summary", "uploaded_at", "finished_at",
]);

const COLUMNS = TAKEOUT_IMPORT_COLUMNS.join(", ");
const STAGES_ARRAY_SQL = `ARRAY[${TAKEOUT_IMPORT_STAGES.map(stage => `'${stage}'`).join(", ")}]`;

function toImport(row) {
    return {
        id:             row.id,
        userId:         Number(row.user_id),
        status:         row.status,
        attempts:       Number(row.attempts),
        nextAttemptAt:  row.next_attempt_at ?? null,
        lastAttemptAt:  row.last_attempt_at ?? null,
        filePath:       row.file_path ?? null,
        sizeBytes:      row.size_bytes == null ? null : Number(row.size_bytes),
        stage:          row.stage ?? null,
        processedItems: Number(row.processed_items ?? 0),
        totalItems:     row.total_items == null ? null : Number(row.total_items),
        errorCode:      row.error_code ?? null,
        errorEntryPath: row.error_entry_path ?? null,
        summary:        row.summary ?? null,
        uploadedAt:     row.uploaded_at ?? null,
        finishedAt:     row.finished_at ?? null,
    };
}

// Records an uploaded package unless the user has an import in progress,
// which it returns instead. Two concurrent calls both miss the other's
// uncommitted row; the partial unique index makes the second insert do
// nothing, and createUploaded reads again.
export const CREATE_UPLOADED_SQL = `
    WITH in_progress AS (
        SELECT ${COLUMNS}, FALSE AS created
        FROM takeout_imports
        WHERE user_id = $2
          AND status IN ('uploaded', 'processing')
    ),
    inserted AS (
        INSERT INTO takeout_imports (id, user_id, file_path, size_bytes)
        SELECT $1::uuid, $2, $3, $4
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
    FROM takeout_imports
    WHERE user_id = $1
    ORDER BY uploaded_at DESC, id DESC
    LIMIT 1
`;

export const IN_PROGRESS_FOR_USER_SQL = `
    SELECT ${COLUMNS}
    FROM takeout_imports
    WHERE user_id = $1
      AND status IN ('uploaded', 'processing')
`;

// Moves the progress of an import being processed forward and extends its
// lease. The stage only advances in TAKEOUT_IMPORT_STAGES order; the counts
// only grow, and processed_items never passes total_items. Parameters: $1
// the import, $2 the stage or null, $3 processed items or null, $4 total
// items or null, $5 the lease in milliseconds.
export const RECORD_PROGRESS_SQL = `
    UPDATE takeout_imports AS target
    SET stage = next.stage,
        total_items = next.total_items,
        processed_items = CASE
            WHEN next.total_items IS NULL THEN next.processed_items
            ELSE LEAST(next.processed_items, next.total_items)
        END,
        next_attempt_at = now() + ($5::bigint * interval '1 millisecond')
    FROM (
        SELECT id,
               CASE
                   WHEN $2::text IS NULL THEN stage
                   WHEN stage IS NULL THEN $2::text
                   WHEN array_position(${STAGES_ARRAY_SQL}, $2::text)
                        > array_position(${STAGES_ARRAY_SQL}, stage::text) THEN $2::text
                   ELSE stage
               END AS stage,
               GREATEST(processed_items, COALESCE($3::integer, 0)) AS processed_items,
               CASE
                   WHEN total_items IS NULL AND $4::integer IS NULL THEN NULL
                   ELSE GREATEST(COALESCE(total_items, 0), COALESCE($4::integer, 0))
               END AS total_items
        FROM takeout_imports
        WHERE id = $1
          AND status = 'processing'
        FOR UPDATE
    ) AS next
    WHERE target.id = next.id
    RETURNING target.id
`;

export const FIND_FILE_OWNERS_SQL = `
    SELECT id, user_id, status, file_path, next_attempt_at > now() AS lease_live
    FROM takeout_imports
    WHERE id = ANY($1::uuid[])
       OR (user_id = ANY($2::integer[]) AND status IN ('uploaded', 'processing'))
`;

const CREATE_ATTEMPTS = 3;

// The leased queue's statuses: a claim moves an import from uploaded to
// processing, and a retry back to uploaded.
const LEASE_STATUSES = Object.freeze({
    pending: TAKEOUT_IMPORT_STATUS.UPLOADED,
    claimed: TAKEOUT_IMPORT_STATUS.PROCESSING,
    failed:  TAKEOUT_IMPORT_STATUS.FAILED,
});

const COMPLETED_STATUSES = Object.freeze([
    TAKEOUT_IMPORT_STATUS.COMPLETED,
    TAKEOUT_IMPORT_STATUS.FAILED,
]);

function optionalCount(value, name) {
    if (value === undefined || value === null) {
        return null;
    }
    if (!Number.isSafeInteger(value) || value < 0 || value > 2147483647) {
        throw new TypeError(`${name} must be a non-negative integer.`);
    }
    return value;
}

/**
 * The progress a pipeline reports, checked: a known stage or none, and
 * counts that are non-negative integers, the processed ones no more than the
 * total when both are given.
 * @param {{ stage?: string|null, processedItems?: number|null, totalItems?: number|null }} progress
 * @returns {{ stage: string|null, processedItems: number|null, totalItems: number|null }}
 */
export function normalizeProgress({ stage = null, processedItems = null, totalItems = null } = {}) {
    if (stage !== null && !TAKEOUT_IMPORT_STAGES.includes(stage)) {
        throw new TypeError(`Unknown takeout import stage: ${stage}`);
    }
    const processed = optionalCount(processedItems, "processedItems");
    const total = optionalCount(totalItems, "totalItems");
    if (processed !== null && total !== null && processed > total) {
        throw new TypeError("processedItems cannot exceed totalItems.");
    }
    return { stage, processedItems: processed, totalItems: total };
}

export class TakeoutImportsStore extends LeasedRequestStore {
    /**
     * @param {Object} [options]
     * @param {(sql: string, params: unknown[]) => Promise<object[]>} [options.dbQuery]
     *     Runs one statement and resolves to its rows.
     * @param {number} [options.retentionMs] - How long a finished import's
     *     row is kept.
     */
    constructor({ dbQuery, retentionMs = IMPORT_RECORD_RETENTION_MS } = {}) {
        super({
            table:             "takeout_imports",
            columns:           TAKEOUT_IMPORT_COLUMNS,
            toRequest:         toImport,
            listOrder:         "uploaded_at",
            completedStatuses: COMPLETED_STATUSES,
            statuses:          LEASE_STATUSES,
            errorColumn:       "error_code",
            dbQuery,
        });
        this._retentionMs = retentionMs;
    }

    /**
     * Records an uploaded package as a new import, unless the user has one
     * in progress, which it returns instead (and records nothing).
     * @param {{ id: string, userId: number, filePath: string, sizeBytes: number }} upload
     * @returns {Promise<{ import: object, created: boolean }>}
     */
    async createUploaded({ id, userId, filePath, sizeBytes }) {
        for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt += 1) {
            const rows = await this._db(CREATE_UPLOADED_SQL, [id, userId, filePath, sizeBytes]);
            if (rows.length > 0) {
                return { import: toImport(rows[0]), created: rows[0].created === true };
            }
        }
        throw new Error("Could not record or read the takeout import in progress.");
    }

    /**
     * The user's latest import, or null.
     * @param {number} userId
     */
    async findLatestForUser(userId) {
        const rows = await this._db(LATEST_FOR_USER_SQL, [userId]);
        return rows.length > 0 ? toImport(rows[0]) : null;
    }

    /**
     * The user's import in progress (uploaded or processing), or null.
     * @param {number} userId
     */
    async findInProgressForUser(userId) {
        const rows = await this._db(IN_PROGRESS_FOR_USER_SQL, [userId]);
        return rows.length > 0 ? toImport(rows[0]) : null;
    }

    /**
     * Moves an import's progress forward (see RECORD_PROGRESS_SQL) and
     * extends its lease by `leaseMs`.
     * @param {string} importId
     * @param {{ stage?: string, processedItems?: number, totalItems?: number }} progress
     * @param {number} leaseMs
     * @returns {Promise<boolean>} Whether the import is still being
     *     processed (false once it is deleted, with its account for example).
     */
    async recordProgress(importId, progress, leaseMs) {
        const { stage, processedItems, totalItems } = normalizeProgress(progress);
        const rows = await this._db(RECORD_PROGRESS_SQL, [
            importId, stage, processedItems, totalItems, leaseMs,
        ]);
        return rows.length > 0;
    }

    /**
     * The import ran to its end, with the pipeline's summary.
     * @param {string} importId
     * @param {{ summary?: object|null }} [result]
     * @returns {Promise<boolean>} Whether the import was still in progress.
     */
    async markDone(importId, { summary = null } = {}) {
        const rows = await this._db(
            `UPDATE takeout_imports
             SET status = 'completed',
                 attempts = attempts + 1,
                 error_code = NULL,
                 error_entry_path = NULL,
                 summary = $2::jsonb,
                 finished_at = now()
             WHERE id = $1
               AND status IN ('uploaded', 'processing')
             RETURNING id`,
            [importId, summary === null ? null : JSON.stringify(summary)]
        );
        return rows.length > 0;
    }

    /**
     * The import stopped with `errorCode`, and the entry it failed on, if
     * any. A summary, when given, records what was done before the failure.
     * @param {string} importId
     * @param {string} errorCode
     * @param {{ entryPath?: string|null, summary?: object|null }} [details]
     * @returns {Promise<boolean>} Whether the import was still in progress.
     */
    async markFailed(importId, errorCode, { entryPath = null, summary = null } = {}) {
        const rows = await this._db(
            `UPDATE takeout_imports
             SET status = 'failed',
                 attempts = attempts + 1,
                 error_code = $2,
                 error_entry_path = $3,
                 summary = COALESCE($4::jsonb, summary),
                 finished_at = now()
             WHERE id = $1
               AND status IN ('uploaded', 'processing')
             RETURNING id`,
            [importId, errorCode, entryPath, summary === null ? null : JSON.stringify(summary)]
        );
        return rows.length > 0;
    }

    // Imports end with markDone or markFailed.
    async markCompleted() {
        throw new Error("Takeout imports are completed with markDone or markFailed.");
    }

    /**
     * Finished imports whose package file is still to be deleted (a process
     * that stopped between recording the outcome and deleting the file).
     * @param {{ limit: number }} options
     */
    async listFinishedWithFile({ limit }) {
        const rows = await this._db(
            `SELECT ${COLUMNS}
             FROM takeout_imports
             WHERE status IN ('completed', 'failed')
               AND file_path IS NOT NULL
             ORDER BY finished_at, id
             LIMIT $1`,
            [limit]
        );
        return rows.map(toImport);
    }

    // The finished import's package file is deleted.
    async clearFilePath(importId) {
        await this._db(
            `UPDATE takeout_imports
             SET file_path = NULL
             WHERE id = $1
               AND status IN ('completed', 'failed')`,
            [importId]
        );
    }

    /**
     * Deletes the finished imports past the retention period whose file is
     * gone.
     * @returns {Promise<number>} How many.
     */
    async deleteExpiredRecords() {
        const rows = await this._db(
            `DELETE FROM takeout_imports
             WHERE status IN ('completed', 'failed')
               AND file_path IS NULL
               AND finished_at <= now() - ($1::bigint * interval '1 millisecond')
             RETURNING id`,
            [this._retentionMs]
        );
        return rows.length;
    }

    /**
     * What the orphaned file sweep needs to know: the imports that files
     * under takeout-imports/ are named after, and the imports in progress of
     * the users whose folders it looks at, each with its owner, status,
     * stored file path and whether its claim's lease is still running.
     * @param {string[]} importIds - UUIDs in lower case.
     * @param {number[]} [userIds]
     */
    async findFileOwners(importIds, userIds = []) {
        if (importIds.length === 0 && userIds.length === 0) {
            return [];
        }
        const rows = await this._db(FIND_FILE_OWNERS_SQL, [importIds, userIds]);
        return rows.map(row => ({
            id:        row.id,
            userId:    Number(row.user_id),
            status:    row.status,
            filePath:  row.file_path ?? null,
            leaseLive: row.lease_live === true,
        }));
    }
}

export const takeoutImportsStore = new TakeoutImportsStore();
