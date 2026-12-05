-- Installation texts with versions (epic #1245, sub-issue #1247).
--
-- Design notes:
--
-- An installation can replace the legal and informational texts bundled with
-- the auth frontend: the privacy policy, the terms of use, the cookie notice
-- and the sign-up data protection notice. institution_text_versions holds
-- what the installation published, one row per publication, for one
-- document and locale. A document and locale without rows shows the bundled
-- text, so this migration inserts nothing and changes no installation.
--
-- 1. Versions. version counts the publications of one document and locale:
-- 1, 2, 3 and so on, without gaps. The row with the highest version is the
-- current one. An insert must carry the next number: a number already taken
-- violates the unique constraint (two administrators publishing at once, the
-- second gets unique_violation), and a number that skips ahead is refused by
-- a trigger.
--
-- 2. Returning to the bundled text. content is the Markdown of the text, at
-- most 20,000 characters. A row whose content is NULL records that the
-- installation returned to the bundled text: it takes the next version
-- number like any publication, and while it is the current row the bundled
-- text applies. Earlier versions stay, and a later publication adds a row
-- after it. A return is only accepted when the current row holds a text, so
-- it is never version 1 and two never follow each other. There is no
-- separate "current" pointer to keep in step with the rows.
--
-- 3. Immutability. The table is append-only, like ai_service_policy_versions
-- (V22) and admin_audit_events (V27): a trigger rejects UPDATE, DELETE and
-- TRUNCATE. The record of which version a user accepted (#1250) can
-- reference a row by id and rely on its content never changing.
--
-- 4. Author. published_by is the id of the administrator who published, and
-- has no foreign key, like admin_audit_events.admin_user_id: the history
-- must outlive the account, and no referential action could clear the
-- column of an append-only row. No name or email is copied. An anonymized
-- account keeps its id, which then names the anonymized account.
--
-- change_reason is the optional short note the administrator writes when
-- publishing, shown in the history. It is free text written by an
-- administrator about a public document.
--
-- No data changes.

CREATE TABLE IF NOT EXISTS institution_text_versions (
    id bigserial NOT NULL,
    institution_id smallint NOT NULL DEFAULT 1,
    document_key varchar(32) NOT NULL,
    locale varchar(10) NOT NULL,
    version integer NOT NULL,
    content text NULL,
    change_reason text NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    published_by integer NOT NULL,
    CONSTRAINT institution_text_versions_pkey PRIMARY KEY (id),
    CONSTRAINT institution_text_versions_institution_fkey
    FOREIGN KEY (institution_id) REFERENCES institution (id),
    CONSTRAINT institution_text_versions_version_key
    UNIQUE (institution_id, document_key, locale, version),
    CONSTRAINT institution_text_versions_document_key_check
    CHECK (
        document_key IN ('privacy', 'terms', 'cookie-notice', 'sign-up-notice')
    ),
    CONSTRAINT institution_text_versions_locale_check
    CHECK (locale IN ('es_CL', 'en_US')),
    CONSTRAINT institution_text_versions_version_check
    CHECK (version >= 1),
    CONSTRAINT institution_text_versions_content_check
    CHECK (
        content IS NULL
        OR (char_length(content) <= 20000 AND content ~ '\S')
    ),
    CONSTRAINT institution_text_versions_change_reason_check
    CHECK (
        change_reason IS NULL
        OR (char_length(change_reason) <= 200 AND change_reason ~ '\S')
    ),
    CONSTRAINT institution_text_versions_published_by_check
    CHECK (published_by > 0)
);

CREATE OR REPLACE FUNCTION check_institution_text_version_sequence()
RETURNS trigger AS $$
DECLARE
    current_version integer;
    current_has_content boolean;
BEGIN
    SELECT version, content IS NOT NULL
    INTO current_version, current_has_content
    FROM institution_text_versions
    WHERE institution_id = NEW.institution_id
        AND document_key = NEW.document_key
        AND locale = NEW.locale
    ORDER BY version DESC
    LIMIT 1;

    IF NEW.version > coalesce(current_version, 0) + 1 THEN
        RAISE EXCEPTION
            'institution_text_versions: version % skips ahead of %.',
            NEW.version, coalesce(current_version, 0)
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.content IS NULL AND NOT coalesce(current_has_content, false) THEN
        RAISE EXCEPTION
            'institution_text_versions: the bundled text already applies.'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS institution_text_versions_sequence
ON institution_text_versions;
CREATE TRIGGER institution_text_versions_sequence
BEFORE INSERT
ON institution_text_versions
FOR EACH ROW
EXECUTE FUNCTION check_institution_text_version_sequence();

CREATE OR REPLACE FUNCTION reject_institution_text_version_change()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'institution_text_versions is append-only: % is not allowed.', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS institution_text_versions_append_only
ON institution_text_versions;
CREATE TRIGGER institution_text_versions_append_only
BEFORE UPDATE OR DELETE
ON institution_text_versions
FOR EACH ROW
EXECUTE FUNCTION reject_institution_text_version_change();

DROP TRIGGER IF EXISTS institution_text_versions_no_truncate
ON institution_text_versions;
CREATE TRIGGER institution_text_versions_no_truncate
BEFORE TRUNCATE
ON institution_text_versions
FOR EACH STATEMENT
EXECUTE FUNCTION reject_institution_text_version_change();
