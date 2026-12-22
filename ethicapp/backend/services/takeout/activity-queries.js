import { externalAgentAuthorNameSql } from "../../helpers/external-agent-author.js";

/**
 * The statements that read a teacher's activities for the activity documents
 * of a takeout package (#1301, epic #1296). See activity-entries.js. The
 * session, phase, group and participant statements serve both activity
 * formats; the item, response, chat and AI service statements here are those
 * of `ethicapp-activity-export/v1`, and those of the generic item model are
 * in generic-activity-queries.js (#1379, epic #1364).
 *
 * ACTIVITY_SESSIONS_SQL takes the teacher's id. Every other statement takes
 * `$1`, the ids of the sessions it returned, and reads the rows of those
 * sessions only, each with the `session_id` it belongs to.
 *
 * Privacy: no statement reads `users.mail`, `sesusers.device` or
 * `external_service_results.raw_payload` into a column. The only read of
 * raw_payload is inside externalAgentAuthorNameSql, which yields the name an
 * AI service's agent had in a room, the name the reports show (#1026).
 *
 * Rows reach a session through its phases: items, groups, responses and
 * chat messages through `stages.sesid`, as the reports do
 * (controllers/activities/report-query-builders.js). A row with no phase,
 * possible only in data older than phases, is left out, except a ranking
 * chat message, whose `chat.sesid` places it. AI service results and
 * mediation decisions have no foreign keys to sessions, phases or groups
 * (V15, V46): they are placed by their own `session_id`, and their phase,
 * question and group ids are exported as stored, without joins.
 *
 * The timestamp columns without a time zone (`stime` of responses and chat
 * messages) store now() in the database's time zone, so they are read back
 * in it, as instants.
 */

// $1 teacher id. Each session the teacher created that was launched, with
// the latest of its activity rows (activity.session is not unique, as in
// controllers/activities/reports.js), in id order: the order of the package.
// A session created but never launched has no activity row, no design and
// no phase, and is left out, as the activities list leaves it out.
// The design's title is the root `title` of an ethicapp-design/v2 document,
// as the library reads it (#1332). A v2 document has no design-level `type`,
// so `design_type` is null for it and the session's own type decides
// (designTypeOf in activity-document.js); a v1 document left by the cutover
// still names its type. Those three columns read the live design, which only
// the v1 format uses.
//
// The activity's design snapshot (#1368) and `uses_generic_model` serve the
// v2 format (generic-activity-entries.js): an activity uses the generic item
// model when its latest activity row has a snapshot or the session has item
// instances or chat rooms (V56). Until #1380 wipes the others, an activity
// that does not is exported as v1.
export const ACTIVITY_SESSIONS_SQL = `
    SELECT
        s.id,
        s.creator,
        s.name,
        s.descr AS description,
        s.status,
        s.time AS created_at,
        s.type AS session_type,
        s.time_mode,
        s.ai_services_enabled,
        s.archived,
        s.current_stage,
        s.finished_at,
        teacher.name AS teacher_name,
        d.design_uuid,
        d.design ->> 'type' AS design_type,
        d.design ->> 'title' AS "designTitle",
        latest_activity.design_snapshot,
        latest_activity.design_schema_version,
        (
            latest_activity.design_snapshot IS NOT NULL
            OR EXISTS (
                SELECT 1 FROM item_instances AS ii WHERE ii.session_id = s.id
            )
            OR EXISTS (
                SELECT 1 FROM chat_rooms AS cr WHERE cr.session_id = s.id
            )
        ) AS uses_generic_model,
        af.ended_phase_id AS pending_ended_phase_id,
        af.requested_at AS pending_requested_at
    FROM sessions AS s
    INNER JOIN LATERAL (
        SELECT a.design AS design_id, a.design_snapshot, a.design_schema_version
        FROM activity AS a
        WHERE a.session = s.id
        ORDER BY a.id DESC
        LIMIT 1
    ) AS latest_activity
        ON TRUE
    LEFT JOIN designs AS d
        ON d.id = latest_activity.design_id
    LEFT JOIN users AS teacher
        ON teacher.id = s.creator
    LEFT JOIN activity_finalizations AS af
        ON af.session_id = s.id
    WHERE s.creator = $1
    ORDER BY s.id
`;

export const PHASES_SQL = `
    SELECT
        st.sesid AS session_id,
        st.id,
        st.number,
        st.type,
        st.anon,
        st.chat,
        st.prev_ans,
        st.question,
        st.grouping,
        st.started_at,
        st.start_trigger,
        st.duration_seconds,
        st.ends_at
    FROM stages AS st
    WHERE st.sesid = ANY($1::integer[])
    ORDER BY st.sesid, st.number, st.id
`;

export const SEMANTIC_DIFFERENTIAL_ITEMS_SQL = `
    SELECT
        st.sesid AS session_id,
        d.stageid AS phase_id,
        d.id,
        d.orden,
        d.title,
        d.title_content_type,
        d.tleft,
        d.tright,
        d.num,
        d.justify,
        d.word_count
    FROM differential AS d
    INNER JOIN stages AS st
        ON st.id = d.stageid
    WHERE st.sesid = ANY($1::integer[])
    ORDER BY st.sesid, d.stageid, d.orden, d.id
`;

export const RANKING_ITEMS_SQL = `
    SELECT
        st.sesid AS session_id,
        a.stageid AS phase_id,
        a.id,
        a.name,
        a.jorder,
        a.justified,
        a.word_count
    FROM actors AS a
    INNER JOIN stages AS st
        ON st.id = a.stageid
    WHERE st.sesid = ANY($1::integer[])
    ORDER BY st.sesid, a.stageid, a.id
`;

// One row per group and member; a group without members has one row with a
// null member_id.
export const GROUPS_SQL = `
    SELECT
        st.sesid AS session_id,
        t.stageid AS phase_id,
        t.id,
        t.leader,
        tu.uid AS member_id,
        tu.anon_mask
    FROM teams AS t
    INNER JOIN stages AS st
        ON st.id = t.stageid
    LEFT JOIN teamusers AS tu
        ON tu.tmid = t.id
       AND tu.uid IS NOT NULL
    WHERE st.sesid = ANY($1::integer[])
    ORDER BY st.sesid, t.stageid, t.id, tu.anon_mask NULLS LAST, tu.uid
`;

// The phase a ranking response belongs to: its own, else its item's.
const RANKING_RESPONSE_PHASE = "COALESCE(sel.stageid, ranked_actor.stageid)";

// The session of a ranking chat message: its phase's, else its own.
const RANKING_CHAT_SESSION = "COALESCE(st.sesid, c.sesid)";

// The participants of each session: the accounts that joined it (sesusers),
// were placed in one of its groups, wrote a response or a chat message in it,
// or that AI service work of it belongs to, except its teacher. Name, gender,
// pseudonym number and whether the account was anonymized; nothing else of
// the account. Responses and chat messages are read from the legacy tables
// and from the generic model (V56): a response through its item instance's
// session, a message through its room's (#1379). The accounts are the ones
// management-console's PARTICIPATION_TAKEOUT_OWNERS_SQL finds for an account
// (helpers/takeout-package-helper.js, #1387), so that forgetting a
// participant expires every package that names them: keep the two in step.
export const PARTICIPANTS_SQL = `
    WITH session_accounts AS (
        SELECT su.sesid AS session_id, su.uid AS user_id
        FROM sesusers AS su
        WHERE su.sesid = ANY($1::integer[])
        UNION
        SELECT st.sesid, tu.uid
        FROM teamusers AS tu
        INNER JOIN teams AS t
            ON t.id = tu.tmid
        INNER JOIN stages AS st
            ON st.id = t.stageid
        WHERE st.sesid = ANY($1::integer[])
        UNION
        SELECT st.sesid, ds.uid
        FROM differential_selection AS ds
        INNER JOIN differential AS d
            ON d.id = ds.did
        INNER JOIN stages AS st
            ON st.id = d.stageid
        WHERE st.sesid = ANY($1::integer[])
        UNION
        SELECT st.sesid, dc.uid
        FROM differential_chat AS dc
        INNER JOIN differential AS d
            ON d.id = dc.did
        INNER JOIN stages AS st
            ON st.id = d.stageid
        WHERE st.sesid = ANY($1::integer[])
        UNION
        SELECT st.sesid, sel.uid
        FROM actor_selection AS sel
        LEFT JOIN actors AS ranked_actor
            ON ranked_actor.id = sel.actorid
        INNER JOIN stages AS st
            ON st.id = ${RANKING_RESPONSE_PHASE}
        WHERE st.sesid = ANY($1::integer[])
        UNION
        SELECT ${RANKING_CHAT_SESSION}, c.uid
        FROM chat AS c
        LEFT JOIN stages AS st
            ON st.id = c.stageid
        WHERE ${RANKING_CHAT_SESSION} = ANY($1::integer[])
        UNION
        SELECT ii.session_id, r.user_id
        FROM responses AS r
        INNER JOIN item_instances AS ii
            ON ii.id = r.item_instance_id
        WHERE ii.session_id = ANY($1::integer[])
        UNION
        SELECT cr.session_id, cm.user_id
        FROM chat_messages AS cm
        INNER JOIN chat_rooms AS cr
            ON cr.id = cm.chat_room_id
        WHERE cr.session_id = ANY($1::integer[])
          AND cm.user_id IS NOT NULL
        UNION
        SELECT j.session_id, j.user_id
        FROM external_service_jobs AS j
        WHERE j.session_id = ANY($1::integer[])
          AND j.user_id IS NOT NULL
        UNION
        SELECT er.session_id, er.user_id
        FROM external_service_results AS er
        WHERE er.session_id = ANY($1::integer[])
          AND er.user_id IS NOT NULL
    )
    SELECT
        sa.session_id,
        u.id,
        u.name,
        u.sex,
        u.anonymized_at IS NOT NULL AS anonymized,
        p.number AS pseudonym_number
    FROM session_accounts AS sa
    INNER JOIN sessions AS s
        ON s.id = sa.session_id
    INNER JOIN users AS u
        ON u.id = sa.user_id
    LEFT JOIN activity_participant_pseudonyms AS p
        ON p.session_id = sa.session_id
       AND p.user_id = u.id
    WHERE u.id IS DISTINCT FROM s.creator
    ORDER BY sa.session_id, u.id
`;

export const SEMANTIC_DIFFERENTIAL_RESPONSES_SQL = `
    SELECT
        st.sesid AS session_id,
        ds.id,
        ds.did,
        ds.uid,
        ds.sel,
        ds.comment,
        ds.iteration,
        ds.stime AT TIME ZONE current_setting('TimeZone') AS submitted_at
    FROM differential_selection AS ds
    INNER JOIN differential AS d
        ON d.id = ds.did
    INNER JOIN stages AS st
        ON st.id = d.stageid
    WHERE st.sesid = ANY($1::integer[])
    ORDER BY st.sesid, ds.id
`;

export const RANKING_RESPONSES_SQL = `
    SELECT
        st.sesid AS session_id,
        sel.id,
        sel.stageid,
        sel.actorid,
        sel.uid,
        sel.orden,
        sel.description,
        sel.stime AT TIME ZONE current_setting('TimeZone') AS submitted_at
    FROM actor_selection AS sel
    LEFT JOIN actors AS ranked_actor
        ON ranked_actor.id = sel.actorid
    INNER JOIN stages AS st
        ON st.id = ${RANKING_RESPONSE_PHASE}
    WHERE st.sesid = ANY($1::integer[])
    ORDER BY st.sesid, sel.id
`;

// A message without a group of its own belongs to its author's group in the
// phase, as in the reports' chat transcript.
function authorGroupSql(messageAlias) {
    return `
        SELECT tu.tmid
        FROM teamusers AS tu
        INNER JOIN teams AS t
            ON t.id = tu.tmid
        WHERE tu.uid = ${messageAlias}.uid
          AND t.sesid = st.sesid
          AND t.stageid = st.id
        ORDER BY tu.tmid
        LIMIT 1`;
}

// In the order the messages were written.
export const SEMANTIC_DIFFERENTIAL_CHAT_SQL = `
    SELECT
        st.sesid AS session_id,
        dc.id,
        dc.did,
        COALESCE(dc.tmid, (${authorGroupSql("dc")})) AS group_id,
        dc.uid,
        dc.external_agent_id,
        esa.service_id AS agent_service_id,
        COALESCE(${externalAgentAuthorNameSql("dc")}, esa.display_name) AS agent_name,
        dc.content,
        dc.stime AT TIME ZONE current_setting('TimeZone') AS sent_at,
        dc.parent_id,
        dc.external_service_result_id
    FROM differential_chat AS dc
    INNER JOIN differential AS d
        ON d.id = dc.did
    INNER JOIN stages AS st
        ON st.id = d.stageid
    LEFT JOIN external_service_agents AS esa
        ON esa.id = dc.external_agent_id
    WHERE st.sesid = ANY($1::integer[])
    ORDER BY st.sesid, dc.stime, dc.id
`;

export const RANKING_CHAT_SQL = `
    SELECT
        ${RANKING_CHAT_SESSION} AS session_id,
        c.id,
        c.stageid,
        COALESCE(c.tmid, (${authorGroupSql("c")})) AS group_id,
        c.uid,
        c.external_agent_id,
        esa.service_id AS agent_service_id,
        COALESCE(${externalAgentAuthorNameSql("c")}, esa.display_name) AS agent_name,
        c.content,
        c.stime AT TIME ZONE current_setting('TimeZone') AS sent_at,
        c.parent_id,
        c.external_service_result_id
    FROM chat AS c
    LEFT JOIN stages AS st
        ON st.id = c.stageid
    LEFT JOIN external_service_agents AS esa
        ON esa.id = c.external_agent_id
    WHERE ${RANKING_CHAT_SESSION} = ANY($1::integer[])
    ORDER BY ${RANKING_CHAT_SESSION}, c.stime, c.id
`;

// The processed callback results of each session, with the job each one
// correlated with. Pending results, which no handler consumed, are left
// out. A result takes its job's session when it arrives
// (services/external-service-jobs.service.js, createResult), so its own
// session_id places it. adapter_result is read; raw_payload and
// sanitized_payload are not. This statement and the next one serve the v1
// format only: they read question_id, the job's polymorphic source and the
// V46/V47 message id columns, which #1399 no longer fills. The v2 format
// reads the V56 references instead (generic-activity-queries.js).
export const AI_SERVICE_RESULTS_SQL = `
    SELECT
        r.session_id,
        r.id,
        r.service_id,
        r.hook_name,
        r.status,
        r.job_id,
        j.hook_name AS job_hook_name,
        j.source_kind,
        j.source_id,
        r.phase_id,
        r.question_id,
        r.group_id,
        r.user_id,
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

export const MEDIATION_DECISIONS_SQL = `
    SELECT
        md.session_id,
        md.service_id,
        md.decision_id,
        md.phase_id,
        md.question_id,
        md.group_id,
        md.job_id,
        md.result_id,
        md.decided_at,
        md.received_at,
        md.record,
        md.window_chat_message_ids,
        md.intervention_chat_message_id,
        md.coverage_evidence_chat_message_ids
    FROM external_service_mediation_decisions AS md
    WHERE md.session_id = ANY($1::integer[])
    ORDER BY md.session_id, md.decided_at, md.id
`;
