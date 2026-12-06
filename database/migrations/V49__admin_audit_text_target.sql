-- The installation text an administrator audit event is about (epic #1245,
-- sub-issue #1249).
--
-- Design notes:
--
-- The management console publishes installation texts and returns them to
-- the bundled text (institution_text_versions, V48), and records each
-- attempt in admin_audit_events (V27). Those events have no target account:
-- they name a document, a locale and the version the attempt published or
-- would have published. The three columns hold that, and are NULL for every
-- other action.
--
-- They hold no text: the content of a version and its change reason stay in
-- institution_text_versions, never in the audit log. The document keys and
-- locales are the ones V48 accepts, so no free text can reach the log
-- through them. A refused attempt (another administrator published first,
-- or the step-up confirmation failed) names the version it would have
-- published, which then belongs to no row or to another administrator's
-- row.
--
-- The columns are added without a default, so existing rows keep NULL. The
-- check names each column as NOT NULL in its second branch: a comparison
-- with NULL is unknown, and a CHECK accepts an unknown result, so a partial
-- target would otherwise pass.
--
-- No data changes.

ALTER TABLE admin_audit_events
ADD COLUMN IF NOT EXISTS target_document_key varchar(32),
ADD COLUMN IF NOT EXISTS target_locale varchar(10),
ADD COLUMN IF NOT EXISTS target_text_version integer;

ALTER TABLE admin_audit_events
DROP CONSTRAINT IF EXISTS admin_audit_events_text_target_check;

ALTER TABLE admin_audit_events
ADD CONSTRAINT admin_audit_events_text_target_check
CHECK (
    (
        target_document_key IS NULL
        AND target_locale IS NULL
        AND target_text_version IS NULL
    )
    OR (
        target_document_key IS NOT NULL
        AND target_locale IS NOT NULL
        AND target_text_version IS NOT NULL
        AND target_document_key IN (
            'privacy', 'terms', 'cookie-notice', 'sign-up-notice'
        )
        AND target_locale IN ('es_CL', 'en_US')
        AND target_text_version >= 1
    )
);
