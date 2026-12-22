import { chatMessageAuthorSql } from "../../helpers/chat-helper.js";

// The activity reports of the generic model (#1375, epic #1364, roadmap #1294
// decision 7): one responses CSV per item type present in the activity, and
// one chat transcript CSV by room. The SQL below selects each CSV's columns
// plus the keys the rows are built and the report-building hook is keyed with
// (#945), which are not exported.

// The responses CSV's columns before the item type's own (the registry's
// `reportColumns`): the response, its participant and group, the phase, the
// item (key, position from 1 and text, `itemText`), the iteration, the item
// revision answered and the submission time. `name` and `gender` are the
// participant's, as stored: a forgotten participant's anonymized name.
export const RESPONSES_REPORT_COMMON_COLUMNS = Object.freeze([
    "id",
    "user_id",
    "team_id",
    "name",
    "gender",
    "phase_number",
    "item_key",
    "position",
    "item_text",
    "iteration",
    "item_revision",
    "time",
]);

// Added after the common columns when superseded item instances are
// included on request.
export const SUPERSEDED_COLUMN = "superseded";

export const CHAT_TRANSCRIPT_COLUMNS = Object.freeze([
    "id",
    "chat_room_id",
    "phase_number",
    "team_id",
    "user_id",
    "external_agent_id",
    "author_role",
    "author_name",
    "gender",
    "external_service_id",
    "message",
    "reply_to",
    "item_key",
    "time",
]);

/**
 * The responses report's SQL: $1 the session id, $2 the item type. Every
 * iteration of every participant's responses to the session's item
 * instances of that type, in phase, item, participant and iteration order.
 * Superseded item instances are left out unless `includeSuperseded`.
 *
 * Besides the CSV's columns it selects the item instance's id, type and
 * definition and the response's body, from which the item text and the
 * type's columns are built (report-rows.js), and the phase id, a row key.
 * `position` is the stored one, from 0.
 */
export function buildResponsesReportSql({ includeSuperseded = false } = {}) {
    return `
        SELECT
            r.id,
            r.user_id,
            r.group_id AS team_id,
            u.name,
            u.sex AS gender,
            st.number AS phase_number,
            ii.item_key,
            ii.position,
            r.iteration,
            r.item_revision,
            r.submitted_at AS time,
            ii.superseded_at IS NOT NULL AS superseded,
            st.id AS phase_id,
            ii.id AS item_instance_id,
            ii.item_type,
            ii.definition,
            r.body
        FROM responses AS r
        INNER JOIN item_instances AS ii
            ON ii.id = r.item_instance_id
        INNER JOIN stages AS st
            ON st.id = ii.phase_id
        INNER JOIN users AS u
            ON u.id = r.user_id
        WHERE ii.session_id = $1
          AND ii.item_type = $2${includeSuperseded ? "" : `
          AND ii.superseded_at IS NULL`}
        ORDER BY st.number, ii.position, ii.id, u.name, r.user_id, r.iteration
    `;
}

/**
 * The chat transcript's SQL: $1 the session id. Every message of every room
 * of the session, closed rooms included, in phase, group, room and time
 * order. Its authors are the room transcript's (`chatMessageAuthorSql()`,
 * helpers/chat-helper.js): an external agent's message is attributed to its
 * service and named by the name its callback gave it in the room (#1026),
 * else by the agent row's name; a participant's or teacher's by their stored
 * name, which is a forgotten participant's anonymized one.
 */
export function buildChatTranscriptSql() {
    const author = chatMessageAuthorSql("cm");
    return `
        SELECT
            cm.id,
            cm.chat_room_id,
            st.number AS phase_number,
            cr.group_id AS team_id,
            cm.user_id,
            cm.external_agent_id,
            ${author.columns},
            u.sex AS gender,
            cm.content AS message,
            cm.parent_id AS reply_to,
            ii.item_key,
            cm.created_at AS time,
            cr.phase_id,
            cm.item_instance_id,
            cm.external_service_result_id,
            -- The agent row's name, which the erasure never redacts (#1155).
            esa.display_name AS external_agent_name
        FROM chat_messages AS cm
        INNER JOIN chat_rooms AS cr
            ON cr.id = cm.chat_room_id
        INNER JOIN stages AS st
            ON st.id = cr.phase_id
        LEFT JOIN item_instances AS ii
            ON ii.id = cm.item_instance_id
        ${author.joins}
        WHERE cr.session_id = $1
        ORDER BY st.number, cr.group_id, cr.id, cm.created_at, cm.id
    `;
}

/**
 * The item types of the session's item instances, superseded ones included,
 * in the order they first appear in the activity: what the reports page
 * offers one responses download for. $1 the session id.
 */
export function buildSessionItemTypesSql() {
    return `
        SELECT ii.item_type
        FROM item_instances AS ii
        INNER JOIN stages AS st
            ON st.id = ii.phase_id
        WHERE ii.session_id = $1
        GROUP BY ii.item_type
        ORDER BY min(st.number), min(ii.position), ii.item_type
    `;
}

// What a row a service adds to the chat transcript may name (#945): the
// session's phases with their item instances, their groups and their rooms.

export function buildSessionPhaseItemsSql() {
    return `
        SELECT
            st.id AS phase_id,
            st.number AS phase_number,
            ii.id AS item_instance_id,
            ii.item_key
        FROM stages AS st
        LEFT JOIN item_instances AS ii
            ON ii.phase_id = st.id
        WHERE st.sesid = $1
        ORDER BY st.number, ii.position, ii.id
    `;
}

export function buildSessionGroupsSql() {
    return `
        SELECT
            t.id AS team_id,
            t.stageid AS phase_id
        FROM teams AS t
        WHERE t.sesid = $1
    `;
}

// Each phase and group's rooms: the open one first, then the latest closed.
export function buildSessionRoomsSql() {
    return `
        SELECT
            cr.id AS chat_room_id,
            cr.phase_id,
            cr.group_id AS team_id
        FROM chat_rooms AS cr
        WHERE cr.session_id = $1
        ORDER BY cr.phase_id, cr.group_id, cr.closed_at IS NULL DESC, cr.id DESC
    `;
}

// The agent row of each contributing service, which names its contributed
// chat rows.
export function buildExternalServiceAgentsSql() {
    return `
        SELECT
            esa.id AS external_agent_id,
            esa.service_id,
            esa.display_name
        FROM external_service_agents AS esa
        WHERE esa.service_id = ANY($1::text[])
    `;
}
