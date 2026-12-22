-- Delete the AI service callbacks that matched no job and answered an
-- activity, which V57 kept (epic #1364, review of wave 6, roadmap #1294).
--
-- Design notes:
--
-- V57 wipes every activity (epic decision B). A callback result that
-- matched no job (job_id NULL) carries no activity reference: the registry
-- stores every callback before it authorizes it (#815), and the references
-- are copied only from a matching job. V57 therefore deleted a job-less
-- result only when its raw_payload has a sessionId or session_id key at any
-- depth. That misses Polyadic's room callbacks, {"room": <name>,
-- "evaluations": [...], "decisions": [...]}, which name their activity in
-- the room name only. A refused one keeps its full payload with status
-- failed, and a proactive one accepted on a verified destination keeps it
-- with status completed: agent messages and mediation decision records whose
-- reasons summarize what participants said.
--
-- The callback shapes of the services in
-- ethicapp/backend/external-services/manifest.json, from their adapters and
-- from ethicapp-ai-additions:
--
-- - polyadic-devils-advocate: {"room", "evaluations", "decisions"?}. The room
--   is ethicapp-s<session>-p<phase>-g<group> before the cutover release and
--   ethicapp-r<chatRoomId> from it on (#1376). The positional pattern is the
--   one of ethicapp-ai-additions' ethicapp_room_cleanup (any id text without
--   a hyphen or a space), a superset of digits only;
-- - argumentation-tutor-system: client_context, the submission's context the
--   tutor echoes (epic decision E), and the top-level sessionId, phaseId,
--   groupId and userId copied from it (before ethicapp-ai-additions#343 also
--   questionId);
-- - mock-ai-response-review: top-level sessionId, phaseId, itemInstanceId and
--   userId;
-- - mock-chat-agent, mock-case-analysis and mock-design-analysis receive no
--   callbacks; a callback posted for them anyway is stored like any other
--   and is covered by the same shapes;
-- - case-analyst-evaluation, case-analyst-evidence-inventory,
--   case-analyst-topic-listing and case-analyst-claim-typology: a camelCase
--   clientContext with correlationId, caseId or designId (and, for claim
--   typologies, questionTextHashes), and a document. A claim typology
--   document has phaseId and questionId keys of the design, so ids are
--   matched at the top level and in client_context only, never at any depth.
--
-- So a job-less result goes when its payload is a JSON object and:
--
-- - its room has one of EthicApp's two forms. A chat room form whose chat
--   room exists is kept: that room belongs to an activity launched after
--   V57, which is possible only where V57 ran in an earlier release than
--   this migration (a development database). At the cutover V57 and V58 run
--   together, every chat room is gone, and every such result goes;
-- - it has a client_context object (snake case: only the tutor sends it);
-- - it has at its top level a key that names an activity, a phase, a group,
--   an item instance, a response, a chat room, a chat message or a legacy
--   question, in either case style, whatever its value, as V57 does for a
--   session.
--
-- Case and design analysis callbacks, an account's erasure, and a job-less
-- callback that names nothing of an activity stay. The rows that refer to a
-- result, chat messages and mediation decisions, do so with ON DELETE SET
-- NULL, and V57 deleted all of them except, on a development database, those
-- of later activities, whose rooms are kept here. Sequences are not touched.

DELETE FROM external_service_results AS result
WHERE
    result.job_id IS NULL
    AND jsonb_typeof(result.raw_payload) = 'object'
    AND (
        (result.raw_payload ->> 'room') ~ '^ethicapp-s[^-\s]+-p[^-\s]+-g[^-\s]+$'
        OR (
            (result.raw_payload ->> 'room') ~ '^ethicapp-r[0-9]+$'
            AND NOT EXISTS (
                SELECT 1
                FROM chat_rooms AS room
                WHERE 'ethicapp-r' || room.id = result.raw_payload ->> 'room'
            )
        )
        OR jsonb_typeof(result.raw_payload -> 'client_context') = 'object'
        OR result.raw_payload ?| ARRAY[
            'sessionId', 'session_id',
            'phaseId', 'phase_id',
            'groupId', 'group_id',
            'itemInstanceId', 'item_instance_id',
            'responseId', 'response_id',
            'chatRoomId', 'chat_room_id',
            'chatMessageId', 'chat_message_id',
            'questionId', 'question_id'
        ]
    );
