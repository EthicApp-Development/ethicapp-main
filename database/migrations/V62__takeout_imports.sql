-- A teacher's imports of a takeout package into this installation (epic
-- #1460, sub-issue #1461).
--
-- Design notes:
--
-- 1. One row per import. The teacher uploads a package; ethicapp stores it
-- under the protected uploads volume and records the row only once the file
-- is complete. ethicapp's web process then imports it in the background on
-- the DB-leased queue that already builds takeout packages (V52)
-- (ethicapp/backend/services/leased-queue/), one import at a time:
--
--   - uploaded: the package is at file_path, waiting for the processor;
--   - processing: claimed by the processor; next_attempt_at is the end of
--     its lease, which every progress write extends. Once it ends (a process
--     that died mid-import), another claim takes the import again and runs
--     it from the start: the import of each case and design is idempotent;
--   - completed: the import ran to its end; summary says what was imported,
--     what already existed and what was left out;
--   - failed: the import stopped with error_code, and error_entry_path when
--     the failure belongs to one entry of the package.
--
-- 2. At most one import in progress (uploaded or processing) per user,
-- enforced by a partial unique index. A second upload while one is in
-- progress is refused.
--
-- 3. Progress, for the teacher's page (epic decision 2): stage
-- (validating, cases, designs, finishing, in that order), processed_items
-- and total_items, the items of the whole import. ethicapp only moves them
-- forward: a stage never goes back, and the counts never decrease, also when
-- a claim runs the import again from the start.
--
-- 4. Files. A package is stored as takeout-imports/<user_id>/<id>.zip under
-- the protected uploads volume, a path the path rule of
-- upload_deletion_requests (V32) accepts, so forgetting an account can
-- delete it. The file is deleted when the import ends, completed or failed,
-- and file_path is cleared then. The protected uploads routes never serve
-- it. The retention constants (30 days for a finished row, the lease, the
-- time limit) live in
-- ethicapp/backend/services/takeout-import/import-retention.js.
--
-- 5. Personal data. A row holds the account id, timestamps, a file path and
-- size, progress counts, an upper-case error code (never a message), the
-- package entry path the failure belongs to (printable ASCII, at most 255
-- characters, as the package reader reports it), and a summary
-- with titles and stable codes, no other document text. The package itself
-- holds the teacher's materials and activities. Deleting the account
-- deletes its imports (ON DELETE CASCADE); forgetting it deletes them too and
-- queues their files for deletion.

CREATE TABLE IF NOT EXISTS takeout_imports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    status varchar(16) NOT NULL DEFAULT 'uploaded',
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    last_attempt_at timestamptz,
    file_path text,
    size_bytes bigint NOT NULL,
    stage varchar(16), -- noqa: RF04
    processed_items integer NOT NULL DEFAULT 0,
    total_items integer,
    error_code varchar(64),
    error_entry_path varchar(255),
    summary jsonb, -- noqa: RF04
    uploaded_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    CONSTRAINT takeout_imports_status_check
    CHECK (status IN ('uploaded', 'processing', 'completed', 'failed')),
    CONSTRAINT takeout_imports_attempts_check
    CHECK (attempts >= 0),
    CONSTRAINT takeout_imports_file_path_check
    CHECK (
        file_path IS NULL
        OR file_path = 'takeout-imports/' || user_id::text || '/' || id::text || '.zip'
    ),
    CONSTRAINT takeout_imports_in_progress_file_check
    CHECK (status NOT IN ('uploaded', 'processing') OR file_path IS NOT NULL),
    CONSTRAINT takeout_imports_size_bytes_check
    CHECK (size_bytes >= 0),
    CONSTRAINT takeout_imports_stage_check
    CHECK (stage IS NULL OR stage IN ('validating', 'cases', 'designs', 'finishing')),
    CONSTRAINT takeout_imports_items_check
    CHECK (
        processed_items >= 0
        AND (total_items IS NULL OR (total_items >= 0 AND processed_items <= total_items))
    ),
    CONSTRAINT takeout_imports_error_code_check
    CHECK (error_code IS NULL OR error_code ~ '^[A-Z][A-Z0-9_]*$'),
    CONSTRAINT takeout_imports_error_entry_path_check
    CHECK (
        error_entry_path IS NULL
        OR (error_code IS NOT NULL AND error_entry_path ~ '^[ -~]{1,255}$')
    ),
    CONSTRAINT takeout_imports_summary_check
    CHECK (summary IS NULL OR jsonb_typeof(summary) = 'object'),
    CONSTRAINT takeout_imports_failed_check
    CHECK (status <> 'failed' OR error_code IS NOT NULL),
    CONSTRAINT takeout_imports_completed_check
    CHECK (status <> 'completed' OR error_code IS NULL),
    CONSTRAINT takeout_imports_finished_check
    CHECK ((status IN ('completed', 'failed')) = (finished_at IS NOT NULL))
);

-- At most one import in progress per user.
CREATE UNIQUE INDEX IF NOT EXISTS takeout_imports_one_in_progress
ON takeout_imports (user_id)
WHERE status IN ('uploaded', 'processing');

-- The processor's claim: the imports in progress that are due.
CREATE INDEX IF NOT EXISTS idx_takeout_imports_due
ON takeout_imports (next_attempt_at)
WHERE status IN ('uploaded', 'processing');

-- A user's latest import, and the foreign key's cascade.
CREATE INDEX IF NOT EXISTS idx_takeout_imports_user_uploaded
ON takeout_imports (user_id, uploaded_at DESC);

-- The retention sweep: finished imports, oldest first.
CREATE INDEX IF NOT EXISTS idx_takeout_imports_finished
ON takeout_imports (finished_at)
WHERE status IN ('completed', 'failed');
