-- Which version of a legal text each account accepted, and which changes of
-- a text ask accounts to accept again (epic #1245, sub-issue #1250).
--
-- Design notes:
--
-- 1. One row per acceptance in user_text_acceptances: the account, the
-- document and locale, the exact text, when, and where (sign-up or
-- sign-in). Rows are only added. Which documents are asked for at sign-in
-- is the application's rule (auth-backend/services/text-acceptance-rules.js).
--
-- 2. The exact text. text_version_id is the institution_text_versions row
-- (V48) that decided the text the account was shown. That table is
-- append-only and its ids never change, so a plain foreign key names one
-- text for good:
--
--   - a row with content: the installation's text; the bundled columns are
--     NULL;
--   - a row without content (a return to the bundled text), or NULL (the
--     installation never published the document in that locale): the
--     bundled text applied, and bundled_revision and bundled_sha256 say
--     which one.
--
-- bundled_revision is the acceptance revision of the bundled file, kept in
-- the repository next to the files
-- (auth-backend/frontend/src/content/acceptance-revisions.json): an integer
-- per document and locale, starting at 1, that maintainers raise only when
-- a bundled text changes in a way users must accept again. bundled_sha256
-- is the SHA-256 of the file as it ships (before the installation's name and
-- contact are filled in): the record of exactly what was shown. It never
-- decides who is asked; the revision does.
--
-- A trigger checks that the version row belongs to the same document and
-- locale, and that the bundled columns are set exactly when the bundled text
-- applied.
--
-- 3. Which changes ask again. institution_text_versions gains
-- requires_acceptance: whether a publication or a return to the bundled
-- text asks every account to accept it at its next sign-in (true), or is a
-- minor change that asks nobody (false). Existing rows get true, and the
-- column is as immutable as the rest of the row (V48's trigger refuses
-- UPDATE). A return to the bundled text also records bundled_revision, the
-- bundled revision shipping when it was published; NULL means revision 1,
-- the only one before this migration.
--
-- text_acceptance_baseline() and text_acceptance_is_current() hold the rule,
-- in one place, for auth-backend's sign-in check and the management
-- console's user page and figures:
--
--   - The history of a document and locale is its rows in version order;
--     while the bundled text applies (no row, or a return to it in force),
--     it continues with the bundled revisions shipped since.
--   - The baseline is the latest point that requires acceptance: the latest
--     row with requires_acceptance, or, while the bundled text applies, the
--     shipped bundled revision when it is above the revision in force when
--     that bundled period began (a revision raised during the period).
--   - An account is up to date when its latest acceptance of that document
--     and locale is of the text in force at or after the baseline. An
--     account without any acceptance is never up to date.
--
-- 4. Personal data. A row holds the account id and what the account did,
-- with no name, email, IP address or browser. Anonymizing or forgetting an
-- account keeps its rows, whose id then names the anonymized account: the
-- record of what was accepted outlives the personal data. Deleting a
-- never-activated account (#875) deletes its rows with it (ON DELETE
-- CASCADE): a sign-up nobody confirmed leaves nothing worth keeping.
--
-- 5. Accounts that exist before this migration have no row. The sign-in
-- check asks each of them to accept at their next sign-in. Sessions open
-- when the migration runs are not ended.
--
-- 6. UPDATE is refused: an acceptance never changes. DELETE stays possible
-- for the cascade above. The foreign key to institution_text_versions also
-- makes PostgreSQL refuse a TRUNCATE of that table (feature_not_supported)
-- before its own append-only trigger would.
--
-- No data changes: the new columns of institution_text_versions are filled
-- by their defaults.

ALTER TABLE institution_text_versions
ADD COLUMN IF NOT EXISTS requires_acceptance boolean NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS bundled_revision integer NULL;

ALTER TABLE institution_text_versions
DROP CONSTRAINT IF EXISTS institution_text_versions_bundled_revision_check;

ALTER TABLE institution_text_versions
ADD CONSTRAINT institution_text_versions_bundled_revision_check
CHECK (bundled_revision IS NULL OR (content IS NULL AND bundled_revision >= 1));

CREATE TABLE IF NOT EXISTS user_text_acceptances (
    id bigserial NOT NULL,
    user_id integer NOT NULL,
    document_key varchar(32) NOT NULL,
    locale varchar(10) NOT NULL,
    text_version_id bigint NULL,
    bundled_revision integer NULL,
    bundled_sha256 char(64) NULL,
    accepted_at timestamptz NOT NULL DEFAULT now(),
    context varchar(16) NOT NULL,
    CONSTRAINT user_text_acceptances_pkey PRIMARY KEY (id),
    CONSTRAINT user_text_acceptances_user_fkey
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT user_text_acceptances_text_version_fkey
    FOREIGN KEY (text_version_id) REFERENCES institution_text_versions (id),
    CONSTRAINT user_text_acceptances_document_key_check
    CHECK (
        document_key IN ('privacy', 'terms', 'cookie-notice', 'sign-up-notice')
    ),
    CONSTRAINT user_text_acceptances_locale_check
    CHECK (locale IN ('es_CL', 'en_US')),
    CONSTRAINT user_text_acceptances_bundled_sha256_check
    CHECK (bundled_sha256 IS NULL OR bundled_sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT user_text_acceptances_bundled_check
    CHECK (
        (bundled_revision IS NULL AND bundled_sha256 IS NULL)
        OR (bundled_revision >= 1 AND bundled_sha256 IS NOT NULL)
    ),
    CONSTRAINT user_text_acceptances_text_identified_check
    CHECK (text_version_id IS NOT NULL OR bundled_revision IS NOT NULL),
    CONSTRAINT user_text_acceptances_context_check
    CHECK (context IN ('sign_up', 'sign_in'))
);

-- The sign-in check and the user page: an account's acceptances of a
-- document and locale, latest first.
CREATE INDEX IF NOT EXISTS idx_user_text_acceptances_user_document
ON user_text_acceptances (user_id, document_key, locale, accepted_at DESC);

-- How many accounts accepted a version, for the version history.
CREATE INDEX IF NOT EXISTS idx_user_text_acceptances_text_version
ON user_text_acceptances (text_version_id)
WHERE text_version_id IS NOT NULL;

CREATE OR REPLACE FUNCTION check_user_text_acceptance()
RETURNS trigger AS $$
DECLARE
    version_document_key varchar(32);
    version_locale varchar(10);
    version_has_content boolean;
BEGIN
    IF NEW.text_version_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT document_key, locale, content IS NOT NULL
    INTO version_document_key, version_locale, version_has_content
    FROM institution_text_versions
    WHERE id = NEW.text_version_id;

    -- A missing row is left to the foreign key.
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF version_document_key <> NEW.document_key OR version_locale <> NEW.locale THEN
        RAISE EXCEPTION
            'user_text_acceptances: version % is not a version of % (%).',
            NEW.text_version_id, NEW.document_key, NEW.locale
            USING ERRCODE = 'check_violation';
    END IF;

    IF version_has_content AND NEW.bundled_sha256 IS NOT NULL THEN
        RAISE EXCEPTION
            'user_text_acceptances: version % is the installation''s text, not the bundled one.',
            NEW.text_version_id
            USING ERRCODE = 'check_violation';
    END IF;

    IF NOT version_has_content AND NEW.bundled_sha256 IS NULL THEN
        RAISE EXCEPTION
            'user_text_acceptances: version % returns to the bundled text, which needs its revision and hash.',
            NEW.text_version_id
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS user_text_acceptances_check
ON user_text_acceptances;
CREATE TRIGGER user_text_acceptances_check
BEFORE INSERT
ON user_text_acceptances
FOR EACH ROW
EXECUTE FUNCTION check_user_text_acceptance();

CREATE OR REPLACE FUNCTION reject_user_text_acceptance_update()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'user_text_acceptances: an acceptance never changes; UPDATE is not allowed.'
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS user_text_acceptances_no_update
ON user_text_acceptances;
CREATE TRIGGER user_text_acceptances_no_update
BEFORE UPDATE
ON user_text_acceptances
FOR EACH ROW
EXECUTE FUNCTION reject_user_text_acceptance_update();

-- The baseline of a document and locale (note 3): the version of the latest
-- row that requires acceptance (0 when none does), and, when a bundled
-- revision raised while the bundled text applies moves the baseline, that
-- row's version and the shipped revision. p_shipped_revision is the bundled
-- revision auth-backend ships now.
CREATE OR REPLACE FUNCTION text_acceptance_baseline(
    p_document_key varchar,
    p_locale varchar,
    p_shipped_revision integer
)
RETURNS TABLE (baseline_version integer, baseline_revision integer)
LANGUAGE sql
STABLE
AS $$
    WITH history AS (
        SELECT version, content IS NULL AS bundled, requires_acceptance, bundled_revision
        FROM institution_text_versions
        WHERE institution_id = 1
            AND document_key = p_document_key
            AND locale = p_locale
    ),
    latest AS (
        SELECT version, bundled, bundled_revision
        FROM history
        ORDER BY version DESC
        LIMIT 1
    ),
    period AS (
        SELECT
            coalesce((SELECT bundled FROM latest), true) AS bundled_in_force,
            coalesce((SELECT version FROM latest), 0) AS started_at_version,
            coalesce((SELECT bundled_revision FROM latest), 1) AS started_at_revision
    ),
    required AS (
        SELECT coalesce(max(version) FILTER (WHERE requires_acceptance), 0) AS version
        FROM history
    )
    SELECT
        CASE
            WHEN period.bundled_in_force AND p_shipped_revision > period.started_at_revision
                THEN period.started_at_version
            ELSE required.version
        END,
        CASE
            WHEN period.bundled_in_force AND p_shipped_revision > period.started_at_revision
                THEN p_shipped_revision
        END
    FROM period, required
$$;

-- Whether an account is up to date for a document and locale (note 3): its
-- latest acceptance is at or after the baseline. False without any
-- acceptance.
CREATE OR REPLACE FUNCTION text_acceptance_is_current(
    p_user_id integer,
    p_document_key varchar,
    p_locale varchar,
    p_shipped_revision integer
)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
    WITH latest_acceptance AS (
        SELECT coalesce(v.version, 0) AS version, a.bundled_revision
        FROM user_text_acceptances a
        LEFT JOIN institution_text_versions v ON v.id = a.text_version_id
        WHERE a.user_id = p_user_id
            AND a.document_key = p_document_key
            AND a.locale = p_locale
        ORDER BY a.accepted_at DESC, a.id DESC
        LIMIT 1
    )
    SELECT coalesce((
        SELECT CASE
            WHEN baseline.baseline_revision IS NULL
                THEN latest_acceptance.version >= baseline.baseline_version
            ELSE latest_acceptance.version = baseline.baseline_version
                AND coalesce(latest_acceptance.bundled_revision, 0) >= baseline.baseline_revision
        END
        FROM latest_acceptance,
            text_acceptance_baseline(p_document_key, p_locale, p_shipped_revision) AS baseline
    ), false)
$$;
