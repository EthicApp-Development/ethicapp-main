-- Keep the structural keys of AI service payloads when a student is forgotten
-- (#1230, follow-up of #1155).
--
-- Design notes:
--
-- Forgetting a student (V31, #876) replaces every non-empty string of the
-- AI service payloads tied to the student (the callback results'
-- raw_payload, sanitized_payload and adapter_result, and the jobs'
-- outbound_payload) with the run's placeholder. V44 kept the agent names.
-- A Polyadic reactive callback answers the job of the student's chat
-- message, so its result takes the student's user_id, and the keys the
-- chat transcript export reads were still replaced: the bridge uses a result
-- only when `adapter_result.hook` is `callback-received` and `status` is
-- `completed`, and each evaluation's `trigger.kind` names what made the
-- agent speak (#1226). With `******` there, the guide's replies to a
-- forgotten student lost their `polyadic_*` values and the evaluations the
-- bridge did not publish lost their rows.
--
-- The keys kept are those whose string value is an identifier that EthicApp
-- or an AI Additions service chooses in code, never user or model text. The
-- inventory covered every payload these columns store: the callbacks of
-- Polyadic Agents, the Argumentation Tutor and Case Analyst (release
-- v2026.12.22-ai-additions, with their schemas in shared/schemas and
-- case-analyst/app/modules/*/schemas), the development mock service, and
-- the adapter_result of every EthicApp adapter.
--
-- - `agente` (V44): each Polyadic callback evaluation's agent, a canonical
--   agent name such as `ConversationGuide` or `Validator`.
-- - `agentName` (V44): each message the Polyadic bridge published
--   (`adapter_result.payload.publishedMessages[].agentName`), the same name.
-- - `hook`: the hook an EthicApp adapter's outcome names in
--   `adapter_result`, one of the catalog's hook names, and the discarded
--   callbacks' record (epic #1414). No service sends a `hook` key.
-- - `status`: a fixed value everywhere it appears. In `adapter_result`, the
--   outcome an adapter records (`completed`, `failed`, `skipped`,
--   `discarded`). In callbacks: the tutor's `studentResult.status`
--   (`student-result/v1`: complete, partial, unavailable), Case Analyst's
--   result status (completed, failed, pending), the `mediation-decision/v1`
--   statuses of Polyadic's decisions (`intervention.status`,
--   `topicCoverage.status`, `topicCoverage.topics[].status`), all enums
--   in code and schema. The external mock service answers `completed`; the
--   development adapter `mock-ai-response-review` also records the
--   `status` of a callback a developer posts by hand, never a student's.
-- - `kind`: Polyadic's `evaluations[].trigger.kind` (`message`, `mention`,
--   `session_start`, `time_milestone`, `inactivity`, or the window step's
--   kind, constants matching `^[a-z][a-z0-9_]*$`) and the decisions'
--   `trigger.kind` (the same values); the tutor's `argumentEvaluation.kind`
--   (analysis, comparison) and `studentResult.sections[].kind` (kebab-case
--   section kinds of `student-result/v1`, chosen in code), also in the
--   tutor adapter's `rubricEvaluation.kind`; Case Analyst's document `kind`
--   (a constant per document type).
-- - `decision_id`: the `mediation-decision/v1` record that asked an agent,
--   in Polyadic's `evaluations[].trigger.decision_id`, a UUID Polyadic
--   generates (uuid4).
-- - `decisionId`: the same UUID in the decisions Polyadic sends
--   (`decisions[].decisionId`, schema pattern of a UUID) and in the bridge's
--   `adapter_result.payload.decisions.invalid[].decisionId` (a UUID or
--   null, loggableDecisionId()).
--
-- Only a string value is kept, and only under one of those keys; every other
-- string, at any depth, is still replaced: the agents' replies
-- (`respuesta`), the messages they evaluated (`mensajes_evaluados`), the
-- room's guide name (`display_name`, `displayName`), a trigger's or a
-- decision's `reason`, topic names, the room name, and every text of the
-- tutor's and Case Analyst's payloads. An object or array under a kept key
-- is redacted as any other value. A key enters this list only when no
-- service ever puts user or model text under it; a service must not start
-- doing so. The management console's redactJsonStrings applies the same
-- rule (KEPT_STRING_KEYS in management-console/backend/helpers/
-- student-ai-service-data-helper.js); its integration suite compares that
-- list with the one of this function, so keep both equal.
--
-- Rows redacted before this migration keep the placeholder: the values they
-- lost cannot be recovered from the payloads. The bridge's export
-- recognizes such a result (`hook` and `status` replaced by the same
-- placeholder, which the handler never writes, the row's own status
-- `completed`, and the published messages and evaluations still there, as
-- arrays): its replies get their agent, the message they answered and their
-- visibility again, and its unpublished evaluations their rows, with
-- `unknown` as the trigger whose kind was replaced.
--
-- The function keeps its signature, so the V31 triggers and their callers
-- use the new rule without change.

CREATE OR REPLACE FUNCTION redact_jsonb_strings(value jsonb, placeholder text)
RETURNS jsonb AS $$
BEGIN
    CASE jsonb_typeof(value)
        WHEN 'string' THEN
            IF value = '""'::jsonb THEN
                RETURN value;
            END IF;
            RETURN to_jsonb(placeholder);
        WHEN 'array' THEN
            RETURN COALESCE(
                (
                    SELECT jsonb_agg(redact_jsonb_strings(item, placeholder) ORDER BY position)
                    FROM jsonb_array_elements(value) WITH ORDINALITY AS items (item, position)
                ),
                '[]'::jsonb
            );
        WHEN 'object' THEN
            RETURN COALESCE(
                (
                    SELECT jsonb_object_agg(
                        key,
                        CASE
                            WHEN key IN (
                                'agente', 'agentName', 'hook', 'status', 'kind', 'decision_id', 'decisionId'
                            ) AND jsonb_typeof(item) = 'string'
                                THEN item
                            ELSE redact_jsonb_strings(item, placeholder)
                        END
                    )
                    FROM jsonb_each(value) AS entries (key, item)
                ),
                '{}'::jsonb
            );
        ELSE
            RETURN value;
    END CASE;
END;
$$ LANGUAGE plpgsql IMMUTABLE;
