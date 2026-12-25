/**
 * The statements that move a PDF render job between its states, apart from
 * the worker (which connects to the database when it is loaded), so that
 * they can be tested against PostgreSQL, and the parameters the worker
 * passes them.
 *
 * Queuing a case's PDF (ENQUEUE_CASE_JOB_SQL) resets its job to `pending`
 * with the file's path and digest, whatever state the job was in, also
 * `processing`: a teacher may upload another PDF while a worker renders the
 * previous one, and a job a crashed worker left `processing` is recovered
 * this way.
 *
 * Each claim writes a random token in metadata.claimToken, and the worker
 * completes or fails the job only while the row is still `processing` with
 * that token (#1454). Queuing the PDF again replaces the metadata, so a
 * render whose PDF was queued again meanwhile changes nothing when it ends:
 * the job stays `pending` for the next claim, or stays with the worker that
 * claimed it since, and that render writes the case's pages and manifest
 * again over the stale ones. Completing or failing a job removes its token.
 *
 * metadata.rerenderRequested marks a job whose result is stale before it is
 * done although its PDF is the same: the management console sets it on a
 * job a worker is processing when it erases the case's author email (#877),
 * because the worker already read the case. Completing a flagged job queues
 * it again instead, with a fresh attempt count, so the case is rendered once
 * more after this worker has stopped writing its files. Claiming a job
 * clears the flag, since the worker that claims it reads the case
 * afterwards.
 *
 * Completing a job also records the SHA-256 and byte count of the PDF the
 * worker rendered (#1317), which its manifest names: rows queued again by
 * the console never had them. The claim token guarantees that the row still
 * describes the file the worker rendered.
 */

export const RERENDER_REQUESTED_KEY = "rerenderRequested";
export const CLAIM_TOKEN_KEY = "claimToken";

// $1 case id, $2 PDF path, $3 SHA-256 and $4 byte count of the PDF, $5 the
// job's metadata. Returns the job with the pdf_render_* column aliases that
// normalizePdfRenderJob reads.
export const ENQUEUE_CASE_JOB_SQL = `
    INSERT INTO pdf_render_jobs (
        owner_type,
        owner_id,
        source_path,
        source_sha256,
        source_byte_count,
        status,
        requested_at,
        next_attempt_at,
        started_at,
        completed_at,
        attempt_count,
        page_count,
        manifest_path,
        error_message,
        metadata
    )
    VALUES (
        'case',
        $1,
        $2,
        $3,
        $4,
        'pending',
        now(),
        now(),
        NULL,
        NULL,
        0,
        NULL,
        NULL,
        NULL,
        $5::jsonb
    )
    ON CONFLICT (owner_type, owner_id)
    DO UPDATE SET
        source_path = EXCLUDED.source_path,
        source_sha256 = EXCLUDED.source_sha256,
        source_byte_count = EXCLUDED.source_byte_count,
        status = 'pending',
        requested_at = now(),
        next_attempt_at = now(),
        started_at = NULL,
        completed_at = NULL,
        attempt_count = 0,
        page_count = NULL,
        manifest_path = NULL,
        error_message = NULL,
        metadata = EXCLUDED.metadata
    RETURNING id AS pdf_render_job_id,
              owner_type AS pdf_render_owner_type,
              owner_id AS pdf_render_owner_id,
              source_path AS pdf_render_source_path,
              source_sha256 AS pdf_render_source_sha256,
              source_byte_count AS pdf_render_source_byte_count,
              status AS pdf_render_status,
              requested_at AS pdf_render_requested_at,
              next_attempt_at AS pdf_render_next_attempt_at,
              started_at AS pdf_render_started_at,
              completed_at AS pdf_render_completed_at,
              attempt_count AS pdf_render_attempt_count,
              max_attempts AS pdf_render_max_attempts,
              page_count AS pdf_render_page_count,
              manifest_path AS pdf_render_manifest_path,
              error_message AS pdf_render_error_message,
              metadata AS pdf_render_metadata;
`;

export const CLAIM_NEXT_JOB_SQL = `
    WITH next_job AS (
        SELECT id
        FROM pdf_render_jobs
        WHERE status = 'pending'
          AND next_attempt_at <= now()
          AND attempt_count < max_attempts
        ORDER BY requested_at ASC, id ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED
    )
    UPDATE pdf_render_jobs AS job
    SET status = 'processing',
        started_at = now(),
        completed_at = NULL,
        error_message = NULL,
        attempt_count = job.attempt_count + 1,
        metadata = (job.metadata - '${RERENDER_REQUESTED_KEY}')
            || jsonb_build_object('${CLAIM_TOKEN_KEY}', gen_random_uuid()::text)
    FROM next_job
    WHERE job.id = next_job.id
    RETURNING job.*;
`;

const FLAGGED = `metadata ? '${RERENDER_REQUESTED_KEY}'`;

// The row is still the claim the worker holds; $n is the claim's token.
function stillClaimed(tokenParameter) {
    return `status = 'processing' AND metadata ->> '${CLAIM_TOKEN_KEY}' = ${tokenParameter}::text`;
}

// $1 job id, $2 page count, $3 manifest path, $4 metadata to merge,
// $5 SHA-256 and $6 byte count of the PDF rendered, $7 the claim's token.
// Returns the job's new status, or no row when the job is no longer that
// claim.
export const MARK_JOB_COMPLETED_SQL = `
    UPDATE pdf_render_jobs
    SET status = CASE WHEN ${FLAGGED} THEN 'pending' ELSE 'completed' END,
        completed_at = CASE WHEN ${FLAGGED} THEN NULL ELSE now() END,
        started_at = CASE WHEN ${FLAGGED} THEN NULL ELSE started_at END,
        attempt_count = CASE WHEN ${FLAGGED} THEN 0 ELSE attempt_count END,
        next_attempt_at = now(),
        page_count = $2,
        manifest_path = $3,
        error_message = NULL,
        metadata = (metadata || $4::jsonb) - '${RERENDER_REQUESTED_KEY}' - '${CLAIM_TOKEN_KEY}',
        source_sha256 = $5::text,
        source_byte_count = $6::bigint
    WHERE id = $1
      AND ${stillClaimed("$7")}
    RETURNING status;
`;

// $1 job id, $2 new status (`pending` to retry, or `failed`), $3 seconds
// before the retry, $4 error message, $5 metadata to merge, $6 the claim's
// token. Returns the job's new status, or no row when the job is no longer
// that claim.
export const MARK_JOB_FAILED_SQL = `
    UPDATE pdf_render_jobs
    SET status = $2::text,
        started_at = NULL,
        completed_at = CASE WHEN $2::text = 'failed' THEN now() ELSE NULL END,
        next_attempt_at = now() + ($3::int * interval '1 second'),
        error_message = $4::text,
        metadata = (metadata || $5::jsonb) - '${CLAIM_TOKEN_KEY}'
    WHERE id = $1
      AND ${stillClaimed("$6")}
    RETURNING status;
`;

// The token the claim wrote on the job row it returned.
export function claimTokenOf(job) {
    return job?.metadata?.[CLAIM_TOKEN_KEY] ?? null;
}

export function completionParams(job, { pageCount, manifestPath, metadata, source }) {
    return [
        job.id,
        pageCount,
        manifestPath,
        JSON.stringify(metadata),
        source.sha256,
        source.byteCount,
        claimTokenOf(job),
    ];
}

export function retryDelaySeconds(attemptCount) {
    return Math.min(60 * Number(attemptCount || 1), 15 * 60);
}

// A failed render is retried while the job has attempts left.
export function failureParams(job, error, observedAt = new Date()) {
    const hasAttemptsLeft = Number(job.attempt_count) < Number(job.max_attempts);
    const message = error?.message || "PDF render failed.";

    return [
        job.id,
        hasAttemptsLeft ? "pending" : "failed",
        hasAttemptsLeft ? retryDelaySeconds(job.attempt_count) : 0,
        message,
        JSON.stringify({
            lastWorkerError: {
                message,
                observedAt: observedAt.toISOString(),
            },
        }),
        claimTokenOf(job),
    ];
}
