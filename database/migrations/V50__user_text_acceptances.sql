-- Which version of a legal text each account accepted (epic #1245, sub-issue
-- #1250).
--
-- Design notes:
--
-- 1. One row per acceptance: the account, the document and locale, the exact
-- text, when, and where (sign-up or sign-in). Rows are only added. The
-- account accepts at sign-up, and accepts again at sign-in whenever the
-- effective text of a document it must accept is not one it accepted: after
-- the installation publishes a version, after it returns to the bundled
-- text, and at the first sign-in of an account that has no acceptance, such
-- as one an administrator created (#1170) or one that existed before this
-- migration. Which documents are asked for is the application's rule
-- (auth-backend/services/text-acceptance.js), not the table's.
--
-- 2. The exact text. text_version_id is the institution_text_versions row
-- (V48) that decided the text the account was shown. That table is
-- append-only and its ids never change, so a plain foreign key names one
-- text for good:
--
--   - a row with content: the installation's text, and bundled_sha256 is
--     NULL;
--   - a row without content (a return to the bundled text): the bundled
--     text applied, and bundled_sha256 says which one;
--   - NULL: the installation never published the document in that locale,
--     the bundled text applied, and bundled_sha256 says which one.
--
-- bundled_sha256 is the SHA-256, in lowercase hexadecimal, of the bundled
-- Markdown file that ships with the auth frontend, as the file is in the
-- release (before the installation's name and contact are filled in). It
-- identifies the bundled text across releases without a release name, which
-- the code does not carry. A release that changes a bundled file gives it a
-- new hash, and the record keeps telling the two texts apart. The sign-in
-- check compares the hash too while the bundled text applies, so such a
-- release asks every account to accept again, as a publication or a return
-- to the bundled text does (maintainer's decision: any change of the
-- effective text). A change of the installation's name or contact changes
-- no hash and asks nothing.
--
-- A trigger checks that the version row belongs to the same document and
-- locale, and that bundled_sha256 is set exactly when the bundled text
-- applied.
--
-- 3. Personal data. A row holds the account id and what the account did,
-- with no name, email, IP address or browser. Anonymizing or forgetting an
-- account keeps its rows, whose id then names the anonymized account: the
-- record of what was accepted outlives the personal data. Deleting a
-- never-activated account (#875) deletes its rows with it (ON DELETE
-- CASCADE): a sign-up nobody confirmed leaves nothing worth keeping.
--
-- 4. Accounts that exist before this migration have no row. The sign-in
-- check asks each of them to accept at their next sign-in. Sessions open
-- when the migration runs are not ended.
--
-- 5. UPDATE is refused: an acceptance never changes. DELETE stays possible
-- for the cascade above. The foreign key to institution_text_versions also
-- makes PostgreSQL refuse a TRUNCATE of that table (feature_not_supported)
-- before its own append-only trigger would.
--
-- No data changes.

CREATE TABLE IF NOT EXISTS user_text_acceptances (
    id bigserial NOT NULL,
    user_id integer NOT NULL,
    document_key varchar(32) NOT NULL,
    locale varchar(10) NOT NULL,
    text_version_id bigint NULL,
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
    CONSTRAINT user_text_acceptances_text_identified_check
    CHECK (text_version_id IS NOT NULL OR bundled_sha256 IS NOT NULL),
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
            'user_text_acceptances: version % returns to the bundled text, which needs its hash.',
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
