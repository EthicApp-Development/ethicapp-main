-- Drop the legacy activity tables and wipe every activity (epic #1364,
-- sub-issue #1380, roadmap #1294).
--
-- Design notes:
--
-- V56 added the generic item, response and chat model next to the per-type
-- tables, and each consumer moved to it in its own sub-issue (epic decision
-- A). This migration removes what only the v1 model used and deletes every
-- activity, finished or not (epic decision B): activities are often left
-- unfinished, because the teacher forgot the finish button or because they
-- were tests, so an unfinished activity does not stop the migration. The
-- cutover runbook announces the wipe, and teachers keep their data through
-- the takeout. Accounts, cases, designs, design analyses and takeout
-- requests stay as they are.
--
-- 1. The legacy tables go first, with their data and their indexes (V31's
--    idx_differential_selection_uid, idx_differential_chat_uid, idx_chat_uid
--    and idx_actor_selection_uid among them): differential,
--    differential_selection and differential_chat (semantic differential),
--    actors and actor_selection (ranking), chat (the ranking's group chat),
--    and jigsaw_role and jigsaw_users, which no code has used since the
--    jigsaw activity was retired. They hold foreign keys to sessions, stages,
--    teams, users and external service agents and results, and nothing
--    refers to them, so dropping them first leaves the wipe below with the
--    generic model only.
--
-- 2. The wipe. Every session goes, with every row that belongs to one:
--    - external service rows of an activity. Jobs and results carry
--      session_id, phase_id and group_id without foreign keys (V15), so the
--      rows of an activity are those with any activity reference, and a
--      result also when its job is deleted. A callback that matched no job
--      has no such column set, so a result without a job also goes when
--      its payload names a session (a sessionId or session_id key at any
--      depth, such as the tutor's client context): it answered an activity,
--      and may hold a participant's text. Jobs and results of no activity
--      stay: case and design analyses (design_analyses and case_analyses
--      keep their job_id), an account's erasure (user-forgotten), and a
--      callback that matched no job and names no session. Every mediation
--      decision has a session (V46), so they all go, and their message
--      links with them (V56);
--    - chat rooms (their messages, replies and decision links cascade),
--      item instances (their responses cascade) and activity rows (their
--      design analyses cascade);
--    - report exports, finalizations and pseudonyms, groups and their
--      members, participants and phases;
--    - sessions. sessions.current_stage points at a phase, so it is cleared
--      first.
--    Each table is named, although several would cascade: the migration
--    says what it deletes, and the final DELETE FROM sessions fails, rather
--    than deleting, if any table still refers to a session.
--
--    No file is deleted. Report exports are streamed to the teacher and
--    never stored; activity_report_exports holds their audit rows only. The
--    protected uploads hold cases, profile pictures and takeout packages,
--    none of them tied to a session, so nothing is queued in
--    upload_deletion_requests.
--
-- 3. The replaced columns:
--    - external_service_jobs.question_id (V15), source_kind and source_id
--      (V38, with idx_external_service_jobs_source and
--      external_service_jobs_source_check), replaced by item_instance_id,
--      response_id, chat_message_id and chat_room_id (V56);
--    - external_service_results.question_id (V15), replaced by the same
--      four columns;
--    - external_service_mediation_decisions.question_id,
--      window_chat_message_ids, intervention_chat_message_id (V46) and
--      coverage_evidence_chat_message_ids (V47, with
--      external_service_mediation_decisions_coverage_check), replaced by
--      chat_room_id and item_instance_id (V56) and the message links of
--      external_service_mediation_decision_messages (epic decision C). The
--      record keeps the decision's references as the service sent them;
--    - activity_report_exports.design_type (V4), the v1 design type, no
--      longer written since reports are built per item type (#1375); the
--      responses report's item type is in metadata.itemType;
--    - designs.locked: a design is in use when an activity was launched from
--      it, which activity says (epic decision D).
--
-- 4. The activity's own rules, which the legacy rows could not meet:
--    - activity.design_snapshot and design_schema_version are required:
--      every activity reads its own copy of the design (#1368).
--      activity_design_snapshot_check (V56) still holds and still checks
--      that the snapshot is a JSON object of its schema version;
--    - a session has one activity: activity.session is required and unique.
--      The launch already refuses a second launch of a session; the index
--      makes the rule hold in the database, and replaces idx_activity_session
--      (V2).
--
-- Sequences are not reset, so a new session never reuses a deleted id that
-- a log, a cache entry or an external service may still hold.

-- 1. The legacy tables. The drops are ordered so that no table is dropped
-- while another one still refers to it.

DROP INDEX IF EXISTS idx_differential_selection_uid;
DROP INDEX IF EXISTS idx_differential_chat_uid;
DROP INDEX IF EXISTS idx_chat_uid;
DROP INDEX IF EXISTS idx_actor_selection_uid;

DROP TABLE differential_selection;
DROP TABLE differential_chat;
DROP TABLE differential;
DROP TABLE actor_selection;
DROP TABLE actors;
DROP TABLE chat;
DROP TABLE jigsaw_users;
DROP TABLE jigsaw_role;

-- 2. The wipe.

DELETE FROM external_service_mediation_decisions;

DELETE FROM external_service_results AS result
WHERE
    result.session_id IS NOT NULL
    OR result.phase_id IS NOT NULL
    OR result.group_id IS NOT NULL
    OR result.item_instance_id IS NOT NULL
    OR result.response_id IS NOT NULL
    OR result.chat_message_id IS NOT NULL
    OR result.chat_room_id IS NOT NULL
    OR result.job_id IN (
        SELECT job.id
        FROM external_service_jobs AS job
        WHERE
            job.session_id IS NOT NULL
            OR job.phase_id IS NOT NULL
            OR job.group_id IS NOT NULL
            OR job.item_instance_id IS NOT NULL
            OR job.response_id IS NOT NULL
            OR job.chat_message_id IS NOT NULL
            OR job.chat_room_id IS NOT NULL
    )
    OR (
        result.job_id IS NULL
        AND (
            jsonb_path_exists(result.raw_payload, 'lax $.**.sessionId')
            OR jsonb_path_exists(result.raw_payload, 'lax $.**.session_id')
        )
    );

DELETE FROM external_service_jobs AS job
WHERE
    job.session_id IS NOT NULL
    OR job.phase_id IS NOT NULL
    OR job.group_id IS NOT NULL
    OR job.item_instance_id IS NOT NULL
    OR job.response_id IS NOT NULL
    OR job.chat_message_id IS NOT NULL
    OR job.chat_room_id IS NOT NULL;

DELETE FROM chat_rooms;
DELETE FROM item_instances;
DELETE FROM activity;
DELETE FROM activity_report_exports;
DELETE FROM activity_finalizations;
DELETE FROM activity_participant_pseudonyms;
DELETE FROM teamusers;
DELETE FROM teams;
DELETE FROM sesusers;

UPDATE sessions
SET current_stage = NULL
WHERE current_stage IS NOT NULL;

DELETE FROM stages;
DELETE FROM sessions;

-- 3. The replaced columns. Indexes and checks on them are dropped by name
-- first, as in V43.

DROP INDEX IF EXISTS idx_external_service_jobs_source;

ALTER TABLE external_service_jobs
DROP CONSTRAINT IF EXISTS external_service_jobs_source_check,
DROP COLUMN question_id,
DROP COLUMN source_kind,
DROP COLUMN source_id;

ALTER TABLE external_service_results
DROP COLUMN question_id;

ALTER TABLE external_service_mediation_decisions
DROP CONSTRAINT IF EXISTS external_service_mediation_decisions_coverage_check,
DROP COLUMN question_id,
DROP COLUMN window_chat_message_ids,
DROP COLUMN intervention_chat_message_id,
DROP COLUMN coverage_evidence_chat_message_ids;

ALTER TABLE activity_report_exports
DROP COLUMN design_type;

ALTER TABLE designs
DROP COLUMN locked;

-- 4. The activity's own rules.

ALTER TABLE activity
ALTER COLUMN design_snapshot SET NOT NULL,
ALTER COLUMN design_schema_version SET NOT NULL,
ALTER COLUMN session SET NOT NULL;

DROP INDEX IF EXISTS idx_activity_session;

CREATE UNIQUE INDEX IF NOT EXISTS uidx_activity_session
ON activity (session);
