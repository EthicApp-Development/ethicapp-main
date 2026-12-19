-- The installation's public base URL, as the teacher reached it, recorded
-- with each takeout request (epic #1296, sub-issue #1302).
--
-- Design notes:
--
-- A takeout package names the installation that made it: the manifest's
-- source.baseUrl and each case representation's
-- metadata.export.sourceInstance. ethicapp has no setting that holds its
-- public URL, and the package is built in the background, away from any
-- HTTP request. POST /takeout records the origin of the teacher's request
-- here (scheme, host and port, nothing else), and the processor reads it
-- when it builds the package.
--
-- The column is nullable: a request recorded before this migration has none,
-- and the processor fails it with SOURCE_BASE_URL_MISSING; the teacher may
-- ask again. It holds no personal data.

ALTER TABLE takeout_requests
ADD COLUMN IF NOT EXISTS source_base_url text;

ALTER TABLE takeout_requests
DROP CONSTRAINT IF EXISTS takeout_requests_source_base_url_check;

ALTER TABLE takeout_requests
ADD CONSTRAINT takeout_requests_source_base_url_check
CHECK (
    source_base_url IS NULL
    OR (
        char_length(source_base_url) <= 2048
        AND source_base_url ~ '^https?://[^/?#[:space:]]+$'
    )
);
