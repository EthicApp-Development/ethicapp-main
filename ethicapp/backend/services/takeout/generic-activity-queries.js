import { externalAgentAuthorNameSql } from "../../helpers/external-agent-author.js";

/**
 * The statements that read the generic item model (V56, epic #1364) for the
 * activity documents of `ethicapp-activity-export/v2` (#1379,
 * generic-activity-entries.js). The session, phase, group and participant
 * statements are in activity-queries.js.
 *
 * Each statement takes `$1`, the ids of the sessions to read, and returns
 * each row with the `session_id` it belongs to. Item instances and rooms
 * carry their session (V56); a response reaches it through its item
 * instance, a chat message through its room, and a mediation decision's
 * message link through its decision.
 *
 * AI service results and mediation decisions are read by their V56
 * references (#1376, #1399): the item instance, response, chat message and
 * room, and the decision's message links.
 *
 * The corrections of a running activity (V59, epic #1414, #1421) are read
 * from `item_instance_revisions` and `phase_restarts`, which reach the
 * session through the item instance and directly.
 *
 * Privacy: no statement reads `users.mail` or
 * `external_service_results.raw_payload` into a column. The only read of
 * raw_payload is inside externalAgentAuthorNameSql, which yields the name an
 * AI service's agent had in a room, the name the reports show (#1026). No
 * statement reads who corrected an item (`corrected_by`) or restarted a
 * phase (`restarted_by`): the activity's teacher, who makes the package, is
 * the only one who can.
 */

// Every item instance, superseded ones included (a phase restart replaces
// them, roadmap #1294 decision 2), in phase, position and creation order.
export const ITEM_INSTANCES_SQL = `
    SELECT
        ii.session_id,
        ii.phase_id,
        ii.id,
        ii.item_key::text AS item_key,
        ii.position,
        ii.item_type,
        ii.definition_schema,
        ii.definition,
        ii.revision,
        ii.superseded_at,
        ii.created_at
    FROM item_instances AS ii
    WHERE ii.session_id = ANY($1::integer[])
    ORDER BY ii.session_id, ii.phase_id, ii.position, ii.id
`;

// Every stored revision of the session's item instances (V59), superseded
// instances included, in instance and revision order. An instance has rows
// only once corrected (#1418): its first correction stores revision 1, the
// definition it was materialized with, and every correction the next one.
export const ITEM_INSTANCE_REVISIONS_SQL = `
    SELECT
        ii.session_id,
        iir.item_instance_id,
        iir.revision,
        iir.definition,
        iir.corrected_at,
        iir.reason
    FROM item_instance_revisions AS iir
    INNER JOIN item_instances AS ii
        ON ii.id = iir.item_instance_id
    WHERE ii.session_id = ANY($1::integer[])
    ORDER BY ii.session_id, iir.item_instance_id, iir.revision
`;

// Every restart of a phase in progress (V59, #1417), with its phase's
// number, in the order they happened.
export const PHASE_RESTARTS_SQL = `
    SELECT
        pr.session_id,
        pr.id,
        pr.phase_id,
        st.number AS phase_number,
        pr.restarted_at,
        pr.reason,
        pr.structural_correction,
        pr.superseded_instances,
        pr.closed_rooms,
        pr.cancelled_jobs
    FROM phase_restarts AS pr
    INNER JOIN stages AS st
        ON st.id = pr.phase_id
    WHERE pr.session_id = ANY($1::integer[])
    ORDER BY pr.session_id, pr.restarted_at, pr.id
`;

// Every room, closed ones included, in phase, group and opening order.
export const CHAT_ROOMS_SQL = `
    SELECT
        cr.session_id,
        cr.phase_id,
        cr.id,
        cr.group_id,
        cr.opened_at,
        cr.closed_at
    FROM chat_rooms AS cr
    WHERE cr.session_id = ANY($1::integer[])
    ORDER BY cr.session_id, cr.phase_id, cr.group_id, cr.id
`;

// Every response, each iteration a row of its own (append-only, roadmap
// decision 4), in submission order.
export const RESPONSES_SQL = `
    SELECT
        ii.session_id,
        r.id,
        r.item_instance_id,
        r.user_id,
        r.group_id,
        r.response_schema,
        r.body,
        r.item_revision,
        r.iteration,
        r.submitted_at
    FROM responses AS r
    INNER JOIN item_instances AS ii
        ON ii.id = r.item_instance_id
    WHERE ii.session_id = ANY($1::integer[])
    ORDER BY ii.session_id, r.id
`;

// Every message of every room, in the order they were written. An agent's
// name is the per-room name its callback gave it, else the agent row's, as
// the chat transcript names it (#1026, #1375). `uid` is the message's user,
// as chatAuthorOf (activity-document-common.js) takes it.
export const CHAT_MESSAGES_SQL = `
    SELECT
        cr.session_id,
        cm.id,
        cm.chat_room_id,
        cm.item_instance_id,
        cm.user_id AS uid,
        cm.external_agent_id,
        esa.service_id AS agent_service_id,
        COALESCE(${externalAgentAuthorNameSql("cm")}, esa.display_name) AS agent_name,
        cm.content,
        cm.content_type,
        cm.created_at,
        cm.parent_id,
        cm.external_service_result_id
    FROM chat_messages AS cm
    INNER JOIN chat_rooms AS cr
        ON cr.id = cm.chat_room_id
    LEFT JOIN external_service_agents AS esa
        ON esa.id = cm.external_agent_id
    WHERE cr.session_id = ANY($1::integer[])
    ORDER BY cr.session_id, cm.created_at, cm.id
`;

// The processed callback results of each session, with the job each one
// correlated with, and the item instance, response, chat message and room
// the result refers to (V56). Pending results, which no handler consumed,
// are left out. A result takes its job's session and references when it
// arrives (services/external-service-jobs.service.js, createResult), so its
// own columns place it. adapter_result is read; raw_payload and
// sanitized_payload are not.
export const AI_SERVICE_RESULTS_SQL = `
    SELECT
        r.session_id,
        r.id,
        r.service_id,
        r.hook_name,
        r.status,
        r.job_id,
        j.hook_name AS job_hook_name,
        r.phase_id,
        r.group_id,
        r.user_id,
        r.item_instance_id,
        r.response_id,
        r.chat_message_id,
        r.chat_room_id,
        r.received_at,
        r.processed_at,
        r.adapter_result
    FROM external_service_results AS r
    LEFT JOIN external_service_jobs AS j
        ON j.id = r.job_id
    WHERE r.session_id = ANY($1::integer[])
      AND r.status IN ('callback-received', 'completed', 'failed', 'unknown-correlation')
    ORDER BY r.session_id, r.received_at, r.id
`;

// The mediation decisions of each session, with their room and item (V56).
// `row_id` relates a decision to its links (the next statement).
export const MEDIATION_DECISIONS_SQL = `
    SELECT
        md.session_id,
        md.id AS row_id,
        md.service_id,
        md.decision_id,
        md.phase_id,
        md.group_id,
        md.chat_room_id,
        md.item_instance_id,
        md.job_id,
        md.result_id,
        md.decided_at,
        md.received_at,
        md.record
    FROM external_service_mediation_decisions AS md
    WHERE md.session_id = ANY($1::integer[])
    ORDER BY md.session_id, md.decided_at, md.id
`;

// The chat messages each mediation decision refers to, one row per
// decision, message and role (epic decision C). `decision_row_id` is the
// decision's `row_id` above. The link keeps no order, so
// the rows come in role, topic (T1, T2, ..., T10) and message order.
export const MEDIATION_DECISION_MESSAGES_SQL = `
    SELECT
        md.session_id,
        link.decision_id AS decision_row_id,
        link.chat_message_id,
        link.role,
        link.topic_id
    FROM external_service_mediation_decision_messages AS link
    INNER JOIN external_service_mediation_decisions AS md
        ON md.id = link.decision_id
    WHERE md.session_id = ANY($1::integer[])
    ORDER BY md.session_id, link.decision_id,
             CASE link.role WHEN 'window' THEN 1 WHEN 'intervention' THEN 2 ELSE 3 END,
             char_length(link.topic_id) NULLS FIRST, link.topic_id, link.chat_message_id
`;
