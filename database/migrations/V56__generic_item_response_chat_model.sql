-- The generic item, response and chat model (epic #1364, sub-issue #1365,
-- roadmap #1294).
--
-- Design notes:
--
-- An activity's phases hold typed items, its participants' responses and its
-- groups' chat in six per-type tables today: differential, actors,
-- differential_selection, actor_selection, differential_chat and chat. This
-- migration adds the generic tables that replace them, so a phase can hold
-- items of any registered type and adding a type needs no new table. The
-- legacy tables and columns stay as they are: each consumer moves to the new
-- tables in its own sub-issue, and the migration of #1380 drops the legacy
-- tables and wipes every activity (epic decisions A and B). No existing
-- column is dropped or altered here, and no data is copied.
--
-- 1. item_instances: an item of the activity's design materialized in a
--    phase when the phase starts. item_key is the item's stable key in the
--    design (ethicapp-design/v2), item_type its type id, definition_schema
--    the schema its definition follows (<type>/v<n>, whose <type> must be
--    item_type, which checks item_type's format too) and definition the
--    definition copied from the design's snapshot. revision counts text
--    corrections, from 1; superseded_at marks the instances a phase restart
--    replaced (roadmap decision 2). At most one instance of an item key per
--    phase is not superseded.
--
-- 2. responses: append-only, one row per submission (roadmap decision 4).
--    user_id is required: a response belongs to a participant. group_id is
--    the participant's group in a team phase. response_schema is the schema
--    body follows (<type>-response/v<n>), item_revision the instance's
--    revision the participant answered and iteration the order of the
--    participant's submissions to the instance, from 1; (item_instance_id,
--    user_id, iteration) is unique, and a concurrent submission that hits it
--    is retried.
--
-- 3. chat_rooms: one room per phase and group (roadmap decision of
--    2026-12-19). closed_at is set when the room closes (a phase restart);
--    at most one room per phase and group is open.
--
-- 4. chat_messages: a room's messages. A participant's or teacher's message
--    has user_id; an external agent's has external_agent_id and, when it was
--    published while a callback was handled, external_service_result_id
--    (V39). item_instance_id names the item a message is about, if any;
--    parent_id the message it answers. content_type is text/plain or
--    text/markdown (#762).
--
-- 5. activity.design_snapshot and activity.design_schema_version: the copy of
--    the design the activity was launched with, which the runtime reads in
--    place of the live design (#1368). Both are NULL for activities launched
--    before the snapshot existed, until #1380 wipes them.
--
-- 6. activity_design_analyses: the ready design analyses copied at launch,
--    or adopted later by input hash (#1369), one row per activity and
--    service, like design_analyses (V25) per design and service. source says
--    which of the two put the row there.
--
-- 7. Foreign keys for external services. external_service_jobs and
--    external_service_results get nullable item_instance_id, response_id,
--    chat_message_id and chat_room_id, which replace the polymorphic
--    question_id (V15) and source_kind/source_id (V38);
--    external_service_mediation_decisions gets chat_room_id and
--    item_instance_id, which replace its room's question_id (V46). The old
--    columns stay until #1380.
--
-- 8. external_service_mediation_decision_messages: the chat messages a
--    mediation decision refers to, one row per decision, message and role
--    (epic decision C). It replaces window_chat_message_ids and
--    intervention_chat_message_id (V46) and
--    coverage_evidence_chat_message_ids (V47). role is window, intervention
--    or evidence; topic_id, a topic id of topic-listing/v1 as the record's
--    topicCoverage names it (T1, T2, ...), is set exactly for evidence. A
--    message may be in a decision's window and be evidence of several
--    topics, so the key spans all four columns. A primary key cannot hold
--    the NULL topic_id of the other roles, so the key is a unique constraint
--    with NULLS NOT DISTINCT (PostgreSQL 15 or later). The link keeps no
--    order and no unresolved reference: both stay in the stored record.
--
-- Ids are integers, like the session, phase and group ids they sit with
-- (node-postgres returns bigint values as strings).
--
-- Validation (roadmap decision of 2026-12-19): the database checks foreign
-- keys, uniqueness, NOT NULL, that definition and body are JSON objects and
-- the format of the schema ids. The server validates content against the
-- canonical schemas through the item type registry. No trigger cross-checks
-- rows of different tables: that a response's schema is of its item's type,
-- that an instance's session is its phase's session, or that a reply is in
-- its parent's room.
--
-- Deletion. Item instances, responses, rooms and messages belong to an
-- activity, so they go with their session, phase or group: item_instances
-- and chat_rooms cascade from sessions, stages and (rooms) teams, responses
-- from item_instances and chat_messages from chat_rooms. The wipe of #1380
-- and the removal of a phase that never started (phase-start-helper.js)
-- then delete them without naming them. Links that are context rather than
-- ownership are set to NULL: a response's group, a message's item, parent
-- and callback result, and every new external service reference, so a job,
-- result or decision keeps its row when what it points to goes. Nothing
-- cascades from users: forgetting a participant rewrites rows and never
-- deletes them (management-console services/user-references.js lists
-- responses.user_id and chat_messages.user_id), so those foreign keys keep
-- the default NO ACTION and an account with responses or messages cannot be
-- deleted. Decision message links go with their decision or their message.

-- 1. Item instances.

CREATE TABLE IF NOT EXISTS item_instances (
    id serial PRIMARY KEY,
    session_id integer NOT NULL
    REFERENCES sessions (id) ON DELETE CASCADE,
    phase_id integer NOT NULL
    REFERENCES stages (id) ON DELETE CASCADE,
    item_key uuid NOT NULL,
    position integer NOT NULL,
    item_type text NOT NULL,
    definition_schema text NOT NULL,
    definition jsonb NOT NULL,
    revision integer NOT NULL DEFAULT 1,
    superseded_at timestamptz NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT item_instances_position_check
    CHECK (position >= 0),
    CONSTRAINT item_instances_definition_schema_check
    CHECK (
        definition_schema ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*/v[1-9][0-9]*$'
        AND split_part(definition_schema, '/', 1) = item_type
    ),
    CONSTRAINT item_instances_definition_check
    CHECK (jsonb_typeof(definition) = 'object'),
    CONSTRAINT item_instances_revision_check
    CHECK (revision >= 1)
);

-- One instance of an item per phase among those not superseded.
CREATE UNIQUE INDEX IF NOT EXISTS item_instances_phase_item_key_current
ON item_instances (phase_id, item_key)
WHERE superseded_at IS NULL;

-- A phase's items in order, and the cascade from stages.
CREATE INDEX IF NOT EXISTS idx_item_instances_phase_position
ON item_instances (phase_id, position);

-- An activity's items, and the cascade from sessions.
CREATE INDEX IF NOT EXISTS idx_item_instances_session
ON item_instances (session_id);

-- 2. Responses.

CREATE TABLE IF NOT EXISTS responses (
    id serial PRIMARY KEY,
    item_instance_id integer NOT NULL
    REFERENCES item_instances (id) ON DELETE CASCADE,
    user_id integer NOT NULL
    REFERENCES users (id),
    group_id integer NULL
    REFERENCES teams (id) ON DELETE SET NULL,
    response_schema text NOT NULL,
    body jsonb NOT NULL,
    item_revision integer NOT NULL,
    iteration integer NOT NULL DEFAULT 1,
    submitted_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT responses_item_instance_user_iteration_key
    UNIQUE (item_instance_id, user_id, iteration),
    CONSTRAINT responses_response_schema_check
    CHECK (response_schema ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*-response/v[1-9][0-9]*$'),
    CONSTRAINT responses_body_check
    CHECK (jsonb_typeof(body) = 'object'),
    CONSTRAINT responses_item_revision_check
    CHECK (item_revision >= 1),
    CONSTRAINT responses_iteration_check
    CHECK (iteration >= 1)
);

-- A participant's responses: forgetting and the deletion of an account.
CREATE INDEX IF NOT EXISTS idx_responses_user
ON responses (user_id);

-- The SET NULL of a deleted group.
CREATE INDEX IF NOT EXISTS idx_responses_group
ON responses (group_id)
WHERE group_id IS NOT NULL;

-- 3. Chat rooms.

CREATE TABLE IF NOT EXISTS chat_rooms (
    id serial PRIMARY KEY,
    session_id integer NOT NULL
    REFERENCES sessions (id) ON DELETE CASCADE,
    phase_id integer NOT NULL
    REFERENCES stages (id) ON DELETE CASCADE,
    group_id integer NOT NULL
    REFERENCES teams (id) ON DELETE CASCADE,
    opened_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz NULL
);

-- One open room per phase and group.
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_phase_group_open
ON chat_rooms (phase_id, group_id)
WHERE closed_at IS NULL;

-- A phase's rooms, and the cascade from stages.
CREATE INDEX IF NOT EXISTS idx_chat_rooms_phase
ON chat_rooms (phase_id);

-- A group's rooms, and the cascade from teams.
CREATE INDEX IF NOT EXISTS idx_chat_rooms_group
ON chat_rooms (group_id);

-- An activity's rooms, and the cascade from sessions.
CREATE INDEX IF NOT EXISTS idx_chat_rooms_session
ON chat_rooms (session_id);

-- 4. Chat messages.

CREATE TABLE IF NOT EXISTS chat_messages (
    id serial PRIMARY KEY,
    chat_room_id integer NOT NULL
    REFERENCES chat_rooms (id) ON DELETE CASCADE,
    item_instance_id integer NULL
    REFERENCES item_instances (id) ON DELETE SET NULL,
    user_id integer NULL
    REFERENCES users (id),
    external_agent_id integer NULL
    REFERENCES external_service_agents (id),
    external_service_result_id uuid NULL
    REFERENCES external_service_results (id) ON DELETE SET NULL,
    parent_id integer NULL
    REFERENCES chat_messages (id) ON DELETE SET NULL,
    content text NOT NULL,
    content_type text NOT NULL DEFAULT 'text/plain',
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT chat_messages_author_check
    CHECK (user_id IS NOT NULL OR external_agent_id IS NOT NULL),
    CONSTRAINT chat_messages_external_service_result_check
    CHECK (external_service_result_id IS NULL OR external_agent_id IS NOT NULL),
    CONSTRAINT chat_messages_content_type_check
    CHECK (content_type IN ('text/plain', 'text/markdown'))
);

-- A room's transcript in order.
CREATE INDEX IF NOT EXISTS idx_chat_messages_room_created
ON chat_messages (chat_room_id, created_at, id);

-- A participant's messages: forgetting and the deletion of an account.
CREATE INDEX IF NOT EXISTS idx_chat_messages_user
ON chat_messages (user_id)
WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_messages_item_instance
ON chat_messages (item_instance_id)
WHERE item_instance_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_messages_parent
ON chat_messages (parent_id)
WHERE parent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_chat_messages_external_service_result
ON chat_messages (external_service_result_id)
WHERE external_service_result_id IS NOT NULL;

-- 5. The design snapshot. Both columns are NULL, or the snapshot is a JSON
-- object whose schemaVersion is design_schema_version. coalesce() keeps a
-- snapshot without schemaVersion from passing as unknown.

ALTER TABLE activity
ADD COLUMN IF NOT EXISTS design_snapshot jsonb NULL,
ADD COLUMN IF NOT EXISTS design_schema_version text NULL;

ALTER TABLE activity
DROP CONSTRAINT IF EXISTS activity_design_snapshot_check;

ALTER TABLE activity
ADD CONSTRAINT activity_design_snapshot_check CHECK (
    (design_snapshot IS NULL AND design_schema_version IS NULL)
    OR (
        design_snapshot IS NOT NULL
        AND jsonb_typeof(design_snapshot) = 'object'
        AND design_schema_version ~ '^ethicapp-design/v[1-9][0-9]*$'
        AND coalesce(design_snapshot ->> 'schemaVersion' = design_schema_version, FALSE)
    )
);

-- 6. The activity's design analyses. Only ready analyses are copied, so the
-- document and its schema are required; input_hash is NULL when the design
-- analysis had none.

CREATE TABLE IF NOT EXISTS activity_design_analyses (
    activity_id integer NOT NULL
    REFERENCES activity (id) ON DELETE CASCADE,
    service_id text NOT NULL,
    document_schema text NOT NULL,
    document jsonb NOT NULL, -- noqa: RF04
    input_hash text NULL,
    source text NOT NULL,
    copied_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT activity_design_analyses_pkey
    PRIMARY KEY (activity_id, service_id),
    CONSTRAINT activity_design_analyses_source_check
    CHECK (source IN ('launch', 'adopted'))
);

-- 7. Foreign keys for external services.

ALTER TABLE external_service_jobs
ADD COLUMN IF NOT EXISTS item_instance_id integer NULL
REFERENCES item_instances (id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS response_id integer NULL
REFERENCES responses (id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS chat_message_id integer NULL
REFERENCES chat_messages (id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS chat_room_id integer NULL
REFERENCES chat_rooms (id) ON DELETE SET NULL;

ALTER TABLE external_service_results
ADD COLUMN IF NOT EXISTS item_instance_id integer NULL
REFERENCES item_instances (id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS response_id integer NULL
REFERENCES responses (id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS chat_message_id integer NULL
REFERENCES chat_messages (id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS chat_room_id integer NULL
REFERENCES chat_rooms (id) ON DELETE SET NULL;

ALTER TABLE external_service_mediation_decisions
ADD COLUMN IF NOT EXISTS chat_room_id integer NULL
REFERENCES chat_rooms (id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS item_instance_id integer NULL
REFERENCES item_instances (id) ON DELETE SET NULL;

-- The jobs, results and decisions of one item, response, message or room,
-- and the SET NULL of a deleted one.
CREATE INDEX IF NOT EXISTS idx_external_service_jobs_item_instance
ON external_service_jobs (item_instance_id)
WHERE item_instance_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_service_jobs_response
ON external_service_jobs (response_id)
WHERE response_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_service_jobs_chat_message
ON external_service_jobs (chat_message_id)
WHERE chat_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_service_jobs_chat_room
ON external_service_jobs (chat_room_id)
WHERE chat_room_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_service_results_item_instance
ON external_service_results (item_instance_id)
WHERE item_instance_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_service_results_response
ON external_service_results (response_id)
WHERE response_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_service_results_chat_message
ON external_service_results (chat_message_id)
WHERE chat_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_service_results_chat_room
ON external_service_results (chat_room_id)
WHERE chat_room_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_service_mediation_decisions_chat_room
ON external_service_mediation_decisions (chat_room_id)
WHERE chat_room_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_service_mediation_decisions_item_instance
ON external_service_mediation_decisions (item_instance_id)
WHERE item_instance_id IS NOT NULL;

-- 8. The chat messages of mediation decisions. The CASE gives a definite
-- result for every role, so a NULL topic_id never makes the check unknown.
-- The foreign keys are named because their default names would pass the
-- 63-character limit and be cut.

CREATE TABLE IF NOT EXISTS external_service_mediation_decision_messages (
    decision_id bigint NOT NULL,
    chat_message_id integer NOT NULL,
    role text NOT NULL,
    topic_id text NULL,
    CONSTRAINT external_service_mediation_decision_messages_decision_fkey
    FOREIGN KEY (decision_id) REFERENCES external_service_mediation_decisions (id)
    ON DELETE CASCADE,
    CONSTRAINT external_service_mediation_decision_messages_message_fkey
    FOREIGN KEY (chat_message_id) REFERENCES chat_messages (id)
    ON DELETE CASCADE,
    CONSTRAINT external_service_mediation_decision_messages_key
    UNIQUE NULLS NOT DISTINCT (decision_id, chat_message_id, role, topic_id),
    CONSTRAINT external_service_mediation_decision_messages_role_check
    CHECK (role IN ('window', 'intervention', 'evidence')),
    CONSTRAINT external_service_mediation_decision_messages_topic_check
    CHECK (
        CASE
            WHEN role = 'evidence'
                THEN (
                    topic_id IS NOT NULL
                    AND topic_id ~ '^T[1-9][0-9]*$'
                    AND char_length(topic_id) <= 6
                )
            ELSE topic_id IS NULL
        END
    )
);

-- The decisions of a message: the participant erasure and the takeout.
CREATE INDEX IF NOT EXISTS idx_external_service_mediation_decision_messages_message
ON external_service_mediation_decision_messages (chat_message_id);
