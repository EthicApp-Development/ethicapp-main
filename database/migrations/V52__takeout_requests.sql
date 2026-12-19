-- A teacher's requests for a takeout package of their cases, designs and
-- activities (epic #1296, sub-issue #1299).
--
-- Design notes:
--
-- 1. One row per request. ethicapp's web process builds the packages in the
-- background on the DB-leased queue that already processes
-- user_erasure_requests (V31) and upload_deletion_requests (V32)
-- (ethicapp/backend/services/leased-queue/), one package at a time:
--
--   - requested: recorded, waiting for the processor;
--   - processing: claimed by the processor; next_attempt_at is the end of
--     its lease, after which another claim may take it again (a process that
--     died mid-build);
--   - ready: the package is at file_path, downloadable until expires_at;
--   - failed: the build failed with error_code; the teacher may ask again;
--   - expired: past expires_at, or replaced by a newer request. Its file is
--     deleted by ethicapp, which then clears file_path.
--
-- 2. At most one request in progress (requested or processing) per user,
-- enforced by a partial unique index. Asking again while one is in progress
-- returns that one. The retention constants (7 days, one in progress, a new
-- request replaces the previous package) live in
-- ethicapp/backend/services/takeout/takeout-retention.js.
--
-- 3. Files. A package is stored under the protected uploads volume as
-- takeouts/<user_id>/<id>.zip, a path that the path rule of
-- upload_deletion_requests (V32) accepts, so forgetting an account can
-- delete it.
--
-- 4. Personal data. A row holds the account id, timestamps, a file path and
-- size, and an upper-case error code, never a message. The package itself
-- holds the teacher's materials and their activities' participants' data.
-- Deleting the account deletes its requests (ON DELETE CASCADE).

CREATE TABLE IF NOT EXISTS takeout_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    status varchar(16) NOT NULL DEFAULT 'requested',
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    last_attempt_at timestamptz,
    file_path text,
    size_bytes bigint,
    error_code varchar(64),
    requested_at timestamptz NOT NULL DEFAULT now(),
    ready_at timestamptz,
    expires_at timestamptz,
    downloaded_at timestamptz,
    CONSTRAINT takeout_requests_status_check
    CHECK (status IN ('requested', 'processing', 'ready', 'failed', 'expired')),
    CONSTRAINT takeout_requests_attempts_check
    CHECK (attempts >= 0),
    CONSTRAINT takeout_requests_file_path_check
    CHECK (
        file_path IS NULL
        OR file_path = 'takeouts/' || user_id::text || '/' || id::text || '.zip'
    ),
    CONSTRAINT takeout_requests_size_bytes_check
    CHECK (size_bytes IS NULL OR size_bytes >= 0),
    CONSTRAINT takeout_requests_error_code_check
    CHECK (error_code IS NULL OR error_code ~ '^[A-Z][A-Z0-9_]*$'),
    CONSTRAINT takeout_requests_ready_check
    CHECK (
        status <> 'ready'
        OR (
            file_path IS NOT NULL
            AND size_bytes IS NOT NULL
            AND ready_at IS NOT NULL
            AND expires_at IS NOT NULL
        )
    ),
    CONSTRAINT takeout_requests_failed_check
    CHECK (status <> 'failed' OR error_code IS NOT NULL),
    CONSTRAINT takeout_requests_expires_check
    CHECK (expires_at IS NULL OR (ready_at IS NOT NULL AND expires_at > ready_at))
);

-- At most one request in progress per user.
CREATE UNIQUE INDEX IF NOT EXISTS takeout_requests_one_in_progress
ON takeout_requests (user_id)
WHERE status IN ('requested', 'processing');

-- The processor's claim: the requests in progress that are due.
CREATE INDEX IF NOT EXISTS idx_takeout_requests_due
ON takeout_requests (next_attempt_at)
WHERE status IN ('requested', 'processing');

-- A user's latest request, and the foreign key's cascade.
CREATE INDEX IF NOT EXISTS idx_takeout_requests_user_requested
ON takeout_requests (user_id, requested_at DESC);
