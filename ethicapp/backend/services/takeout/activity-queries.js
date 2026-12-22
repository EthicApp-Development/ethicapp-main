/**
 * The statements that read a teacher's activities for the activity documents
 * of a takeout package (#1301, epic #1296): the sessions, phases, groups and
 * participants. The item instances, responses, chat and AI service work of
 * the generic item model are read by generic-activity-queries.js (#1379,
 * epic #1364). See generic-activity-entries.js.
 *
 * ACTIVITY_SESSIONS_SQL takes the teacher's id. Every other statement takes
 * `$1`, the ids of the sessions it returned, and reads the rows of those
 * sessions only, each with the `session_id` it belongs to.
 *
 * Privacy: no statement reads `users.mail` or `sesusers.device` into a
 * column.
 *
 * Groups reach a session through their phase (`stages.sesid`), as the
 * reports do (controllers/activities/report-query-builders.js).
 */

// $1 teacher id. Each session the teacher created that was launched, with
// its activity row (one per session, V57), in id order: the order of the
// package. A session created but never launched has no activity row, no
// design and no phase, and is left out, as the activities list leaves it
// out. The activity's design snapshot (#1368) is the design the document
// describes; the design row gives only its UUID.
export const ACTIVITY_SESSIONS_SQL = `
    SELECT
        s.id,
        s.creator,
        s.name,
        s.descr AS description,
        s.status,
        s.time AS created_at,
        s.time_mode,
        s.ai_services_enabled,
        s.archived,
        s.current_stage,
        s.finished_at,
        teacher.name AS teacher_name,
        d.design_uuid,
        a.design_snapshot,
        a.design_schema_version,
        af.ended_phase_id AS pending_ended_phase_id,
        af.requested_at AS pending_requested_at
    FROM sessions AS s
    INNER JOIN activity AS a
        ON a.session = s.id
    LEFT JOIN designs AS d
        ON d.id = a.design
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

// The participants of each session: the accounts that joined it (sesusers),
// were placed in one of its groups, wrote a response (through its item
// instance's session) or a chat message (through its room's) in it, or that
// AI service work of it belongs to, except its teacher. Name, gender,
// pseudonym number and whether the account was anonymized; nothing else of
// the account. The accounts are the ones management-console's
// PARTICIPATION_TAKEOUT_OWNERS_SQL finds for an account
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
