-- Item instance revisions, the phase restart log and cancelled jobs (epic
-- #1414, sub-issue #1415, roadmap #1294 step 10).
--
-- Design notes:
--
-- A teacher can correct a running activity (epic decisions of 2026-12-23):
-- a text correction makes a new revision of an item instance, and a phase
-- restart supersedes the phase's instances, closes its chat rooms and
-- cancels its pending AI service jobs. This migration adds what those
-- operations record. It only adds tables, indexes, triggers and a status
-- value; no existing row changes.
--
-- 1. item_instance_revisions: the definition of every revision of an item
--    instance (item_instances.revision, V56), with who made it, when and
--    why. Revision 1 is the definition at materialization; the correction
--    helper (sub-issue 04) inserts it lazily, on the instance's first
--    correction, so phase start writes nothing here. Revision 1 has no
--    author (corrected_by NULL) and every later revision has one, which the
--    check ties together. corrected_at defaults to now(); the writer of
--    revision 1 may pass the instance's created_at. The table doubles as
--    the audit of text corrections, and lets a report show the text a
--    response answered (responses.item_revision). Nothing cross-checks that
--    the latest revision here is item_instances.revision (V56's rule: no
--    trigger cross-checks rows of different tables).
--
-- 2. phase_restarts: one row per restart of a phase in progress (sub-issue
--    03), with who restarted it, when, why, whether a structural correction
--    caused it, and how many item instances it superseded, chat rooms it
--    closed and jobs it cancelled.
--
-- 3. external_service_jobs.status gets 'cancelled' (epic decision 6): the
--    hook jobs of a restarted phase's superseded instances and closed rooms
--    that were pending or dispatched. Every earlier value stays.
--
-- Append-only. Both tables refuse UPDATE, DELETE and TRUNCATE by trigger,
-- like admin_audit_events (V27), except a DELETE whose parent row is already
-- gone: their rows belong to an activity and go with it, through ON DELETE
-- CASCADE from item_instances (revisions) or from sessions and stages
-- (restarts). PostgreSQL runs a cascade after it removes the parent row, so
-- the row trigger sees the parent gone and lets the cascade through, while a
-- DELETE of a row whose parent still exists is refused. The paths that
-- remove those parents are V57-style wipes (DELETE FROM item_instances,
-- stages and sessions), the removal of leftover phases that never started
-- (phase-start-helper.js, which cannot have a restart) and the tests; the
-- application deletes no session, and the management console forgets
-- accounts without deleting their activities. A later wipe that truncates
-- these tables must drop the TRUNCATE triggers first.
--
-- Users. corrected_by and restarted_by reference users with the default NO
-- ACTION, as ai_service_policy_versions.created_by (V22) does for its
-- append-only rows. Forgetting a teacher anonymizes the account and keeps
-- its id (management-console services/user-references.js: kept), so the rows
-- never change and the trigger allows no UPDATE at all. Only a
-- never-activated account can be deleted, and the console refuses one that
-- these columns reference; such an account cannot have run an activity
-- anyway. reason is the teacher's note about the activity and is kept with
-- the row, as the policy versions keep their note.
--
-- Ids are integers, like the session, phase and instance ids they sit with.

-- 1. Item instance revisions.

CREATE TABLE IF NOT EXISTS item_instance_revisions (
    item_instance_id integer NOT NULL
    REFERENCES item_instances (id) ON DELETE CASCADE,
    revision integer NOT NULL,
    definition jsonb NOT NULL,
    corrected_by integer NULL
    REFERENCES users (id),
    corrected_at timestamptz NOT NULL DEFAULT now(),
    reason text NULL,
    CONSTRAINT item_instance_revisions_pkey
    PRIMARY KEY (item_instance_id, revision),
    CONSTRAINT item_instance_revisions_revision_check
    CHECK (revision >= 1),
    CONSTRAINT item_instance_revisions_definition_check
    CHECK (jsonb_typeof(definition) = 'object'),
    CONSTRAINT item_instance_revisions_corrected_by_check
    CHECK ((revision = 1) = (corrected_by IS NULL))
);

-- A teacher's corrections: the console's check before it deletes an account.
CREATE INDEX IF NOT EXISTS idx_item_instance_revisions_corrected_by
ON item_instance_revisions (corrected_by)
WHERE corrected_by IS NOT NULL;

-- 2. Phase restarts.

CREATE TABLE IF NOT EXISTS phase_restarts (
    id serial PRIMARY KEY,
    session_id integer NOT NULL
    REFERENCES sessions (id) ON DELETE CASCADE,
    phase_id integer NOT NULL
    REFERENCES stages (id) ON DELETE CASCADE,
    restarted_by integer NOT NULL
    REFERENCES users (id),
    restarted_at timestamptz NOT NULL DEFAULT now(),
    reason text NULL,
    structural_correction boolean NOT NULL,
    superseded_instances integer NOT NULL,
    closed_rooms integer NOT NULL,
    cancelled_jobs integer NOT NULL,
    CONSTRAINT phase_restarts_counts_check
    CHECK (superseded_instances >= 0 AND closed_rooms >= 0 AND cancelled_jobs >= 0)
);

-- An activity's restarts in order, and the cascade from sessions.
CREATE INDEX IF NOT EXISTS idx_phase_restarts_session
ON phase_restarts (session_id, restarted_at, id);

-- A phase's restarts in order, and the cascade from stages.
CREATE INDEX IF NOT EXISTS idx_phase_restarts_phase
ON phase_restarts (phase_id, restarted_at, id);

-- A teacher's restarts: the console's check before it deletes an account.
CREATE INDEX IF NOT EXISTS idx_phase_restarts_restarted_by
ON phase_restarts (restarted_by);

-- Append-only, except the cascade from a parent that is gone.

CREATE OR REPLACE FUNCTION reject_item_instance_revision_change()
RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF NOT EXISTS (SELECT 1 FROM item_instances WHERE id = OLD.item_instance_id) THEN
            RETURN OLD;
        END IF;
    END IF;
    RAISE EXCEPTION 'item_instance_revisions is append-only: % is not allowed.', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS item_instance_revisions_append_only
ON item_instance_revisions;
CREATE TRIGGER item_instance_revisions_append_only
BEFORE UPDATE OR DELETE
ON item_instance_revisions
FOR EACH ROW
EXECUTE FUNCTION reject_item_instance_revision_change();

DROP TRIGGER IF EXISTS item_instance_revisions_no_truncate
ON item_instance_revisions;
CREATE TRIGGER item_instance_revisions_no_truncate
BEFORE TRUNCATE
ON item_instance_revisions
FOR EACH STATEMENT
EXECUTE FUNCTION reject_item_instance_revision_change();

CREATE OR REPLACE FUNCTION reject_phase_restart_change()
RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF NOT EXISTS (SELECT 1 FROM sessions WHERE id = OLD.session_id)
            OR NOT EXISTS (SELECT 1 FROM stages WHERE id = OLD.phase_id) THEN
            RETURN OLD;
        END IF;
    END IF;
    RAISE EXCEPTION 'phase_restarts is append-only: % is not allowed.', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS phase_restarts_append_only
ON phase_restarts;
CREATE TRIGGER phase_restarts_append_only
BEFORE UPDATE OR DELETE
ON phase_restarts
FOR EACH ROW
EXECUTE FUNCTION reject_phase_restart_change();

DROP TRIGGER IF EXISTS phase_restarts_no_truncate
ON phase_restarts;
CREATE TRIGGER phase_restarts_no_truncate
BEFORE TRUNCATE
ON phase_restarts
FOR EACH STATEMENT
EXECUTE FUNCTION reject_phase_restart_change();

-- 3. The cancelled job status, with every value of V24.

ALTER TABLE external_service_jobs
DROP CONSTRAINT IF EXISTS external_service_jobs_status_check;

ALTER TABLE external_service_jobs
ADD CONSTRAINT external_service_jobs_status_check
CHECK (status IN (
    'pending',
    'dispatched',
    'callback-received',
    'completed',
    'failed',
    'skipped',
    'expired',
    'open',
    'closed',
    'cancelled'
));
