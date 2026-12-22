import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import * as Yup from "yup";
import { externalAgentAuthorNameSql } from "./external-agent-author.js";

// Chat messages of the rooms (`chat_messages`, V56; epic #1364, #1373). A
// message belongs to one room (helpers/chat-rooms.js), and may name the item
// instance it is about. A participant's or the teacher's message has a user;
// an external agent's has the agent and, when it was published while a
// callback was handled, the callback result (#947).

// Any uuid Postgres accepts, whatever its version: external_service_results
// ids come from gen_random_uuid() (v4), but the format check stays loose.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The content types a chat message may have (#762, V56). */
export const CHAT_CONTENT_TYPES = Object.freeze(["text/plain", "text/markdown"]);

/**
 * The only content type of a person's message (decision of 2026-12-21, epic
 * #1364): participants and teachers write plain text. Only an external
 * agent's message, which has no user, may be `text/markdown`.
 */
export const HUMAN_CHAT_CONTENT_TYPE = "text/plain";

export const CHAT_REQUEST_CODES = Object.freeze({
    UNSUPPORTED_CONTENT_TYPE: "UNSUPPORTED_CONTENT_TYPE",
});

const UNSUPPORTED_CONTENT_TYPE_MESSAGES = Object.freeze({
    en_US: "Chat messages can only be plain text.",
    es_CL: "Los mensajes del chat solo pueden ser texto plano.",
});

/**
 * The refusal of the `content_type` a person sent with a chat message, or
 * null when it is absent or `text/plain`. Pure.
 *
 * @param {unknown} contentType - The request's `content_type`.
 * @param {"es_CL"|"en_US"} [locale="en_US"]
 * @returns {{ status: 400, code: string, error: string }|null}
 */
export function humanContentTypeRefusal(contentType, locale = "en_US") {
    if (contentType === undefined || contentType === null
        || contentType === HUMAN_CHAT_CONTENT_TYPE) {
        return null;
    }
    return {
        status: 400,
        code:   CHAT_REQUEST_CODES.UNSUPPORTED_CONTENT_TYPE,
        error:  UNSUPPORTED_CONTENT_TYPE_MESSAGES[locale]
            ?? UNSUPPORTED_CONTENT_TYPE_MESSAGES.en_US,
    };
}

// The external_service_results id an agent chat message links to (#947),
// lower-cased, or null when the value is missing or not a uuid.
export function normalizeExternalServiceResultId(value) {
    if (typeof value !== "string") {
        return null;
    }
    const trimmed = value.trim();
    return UUID_PATTERN.test(trimmed) ? trimmed.toLowerCase() : null;
}

const chatMessageSchema = Yup.object({
    chatRoomId:              Yup.number().integer().positive().required(),
    itemInstanceId:          Yup.number().integer().positive().nullable(),
    userId:                  Yup.number().integer().positive().nullable(),
    externalAgentId:         Yup.number().integer().positive().nullable(),
    // The callback result an agent message was published from (#947).
    externalServiceResultId: Yup.string().matches(UUID_PATTERN).nullable(),
    parentId:                Yup.number().integer().positive().nullable(),
    content:                 Yup.string().trim().min(1).max(2000).required(),
    contentType:             Yup.string().oneOf(CHAT_CONTENT_TYPES).required(),
}).test(
    "human-or-external-author",
    "A chat message requires either userId or externalAgentId.",
    value => Boolean(value?.userId || value?.externalAgentId)
).test(
    "result-link-for-agent-messages",
    "Only a message with externalAgentId can link a callback result.",
    value => !value?.externalServiceResultId || Boolean(value?.externalAgentId)
).test(
    "plain-text-for-people",
    "A message with userId must be text/plain.",
    value => !value?.userId || value?.contentType === HUMAN_CHAT_CONTENT_TYPE
);

function idOrNull(value) {
    return value === null || value === undefined || value === "" ? null : Number(value);
}

// The columns of a saved message, as saveChatMessage() returns them.
const MESSAGE_COLUMNS = `
    id, chat_room_id, item_instance_id, user_id, external_agent_id,
    external_service_result_id, parent_id, content, content_type, created_at
`;

// $1 room, $2 item instance, $3 user, $4 agent, $5 callback result,
// $6 parent, $7 content, $8 content type. No row when the room is unknown or
// closed, the item instance is not of the room's phase, or the parent is not
// a message of the room.
export const INSERT_CHAT_MESSAGE_SQL = `
    INSERT INTO chat_messages (
        chat_room_id, item_instance_id, user_id, external_agent_id,
        external_service_result_id, parent_id, content, content_type
    )
    SELECT r.id, $2::integer, $3::integer, $4::integer, $5::uuid, $6::integer, $7::text, $8::text
    FROM chat_rooms AS r
    WHERE r.id = $1
      AND r.closed_at IS NULL
      AND (
          $2::integer IS NULL
          OR EXISTS (
              SELECT 1
              FROM item_instances AS ii
              WHERE ii.id = $2::integer
                AND ii.phase_id = r.phase_id
          )
      )
      AND (
          $6::integer IS NULL
          OR EXISTS (
              SELECT 1
              FROM chat_messages AS parent
              WHERE parent.id = $6::integer
                AND parent.chat_room_id = r.id
          )
      )
    RETURNING ${MESSAGE_COLUMNS}
`;

/**
 * Stores one message in a room.
 *
 * @param {Object} data
 * @param {number} data.chatRoomId - The room; it must be open.
 * @param {number|null} [data.itemInstanceId] - The item instance the message
 *     is about, of the room's phase.
 * @param {number|null} [data.userId] - The participant or teacher who wrote
 *     it.
 * @param {number|null} [data.externalAgentId] - The external agent who wrote
 *     it.
 * @param {string|null} [data.externalServiceResultId] - The callback result
 *     an agent message was published from.
 * @param {number|null} [data.parentId] - The message of the room it answers.
 * @param {string} data.content - From 1 to 2000 characters once trimmed.
 * @param {string} [data.contentType="text/plain"] - One of
 *     CHAT_CONTENT_TYPES. A message with a user (a participant or a
 *     teacher) is refused unless it is `text/plain`; only an agent's message
 *     may be `text/markdown`.
 * @param {{ execSQL?: Function }} [dependencies] - Replaced in tests.
 * @returns {Promise<Object|false>} The saved `chat_messages` row, or false
 *     when the message is invalid or the room refuses it.
 */
export async function saveChatMessage(data, { execSQL = rpg2.execSQL } = {}) {
    try {
        const message = await chatMessageSchema.validate({
            chatRoomId:              idOrNull(data?.chatRoomId),
            itemInstanceId:          idOrNull(data?.itemInstanceId),
            userId:                  idOrNull(data?.userId),
            externalAgentId:         idOrNull(data?.externalAgentId),
            externalServiceResultId: data?.externalServiceResultId ?? null,
            parentId:                idOrNull(data?.parentId),
            content:                 data?.content,
            contentType:             data?.contentType ?? "text/plain",
        }, { abortEarly: false, stripUnknown: true });

        const rows = await execSQL({
            sql:       INSERT_CHAT_MESSAGE_SQL,
            dbcon:     config.dbconnString,
            sqlParams: [
                message.chatRoomId,
                message.itemInstanceId ?? null,
                message.userId ?? null,
                message.externalAgentId ?? null,
                message.externalServiceResultId ?? null,
                message.parentId ?? null,
                message.content,
                message.contentType,
            ],
        });
        if (rows.length === 0) {
            console.warn("[ChatHelper::saveChatMessage] The room refused the message.", {
                chatRoomId: message.chatRoomId,
            });
            return false;
        }
        return rows[0];
    } catch (error) {
        console.error("[ChatHelper::saveChatMessage] Could not save the message.",
            error?.name === "ValidationError" ? error.errors : error);
        return false;
    }
}

// $1 phase id. Messages per room and author. `legacy_question_id` is the
// phase's first `differential` question, which the dashboard joins counts
// with until #1378; #1380 removes it with the table.
export const PHASE_MESSAGE_COUNT_SQL = `
    SELECT r.id AS chat_room_id,
           r.phase_id,
           r.group_id,
           m.user_id,
           COUNT(*) AS message_count,
           (
               SELECT d.id
               FROM differential AS d
               WHERE d.stageid = r.phase_id
               ORDER BY d.orden, d.id
               LIMIT 1
           ) AS legacy_question_id
    FROM chat_messages AS m
    INNER JOIN chat_rooms AS r
        ON r.id = m.chat_room_id
    WHERE r.phase_id = $1
    GROUP BY r.id, r.phase_id, r.group_id, m.user_id
    ORDER BY r.id, m.user_id NULLS LAST
`;

/**
 * The number of messages of each author in each room of a phase. An agent's
 * messages count under `userId` null.
 *
 * @param {number|string} phaseId
 * @param {{ query?: Function }} [dependencies]
 * @returns {Promise<Array<{ chatRoomId: number, phaseId: number,
 *     teamId: number, userId: number|null, messageCount: number,
 *     questionId: number|null }>>} `questionId` is the phase's first legacy
 *     question, for the dashboard until #1378.
 */
export async function countPhaseMessages(phaseId, { query = rpg2.execSQL } = {}) {
    const rows = await query({
        sql:       PHASE_MESSAGE_COUNT_SQL,
        dbcon:     config.dbconnString,
        sqlParams: [Number(phaseId)],
    });
    return rows.map(row => ({
        chatRoomId:   Number(row.chat_room_id),
        phaseId:      Number(row.phase_id),
        teamId:       Number(row.group_id),
        userId:       row.user_id == null ? null : Number(row.user_id),
        messageCount: Number.parseInt(row.message_count, 10),
        questionId:   row.legacy_question_id == null ? null : Number(row.legacy_question_id),
    }));
}

/**
 * Who wrote the `chat_messages` row aliased `alias`, for the room transcript
 * below and the activity's chat transcript report (#1375): `columns` selects
 * `author_role` (`external_service` for an external agent's message, else
 * the user's role), `author_name` (an agent's per-room name from its
 * callback, #1026, else the agent row's name, else the user's stored name)
 * and `external_service_id`; `joins` joins the message's user as `u` and its
 * agent as `esa`.
 *
 * @param {string} [alias="m"]
 * @returns {{ columns: string, joins: string }}
 */
export function chatMessageAuthorSql(alias = "m") {
    return {
        columns: `CASE
               WHEN esa.id IS NOT NULL THEN 'external_service'
               ELSE u.role
           END AS author_role,
           -- An agent's per-room name from its callback (#1026).
           COALESCE(${externalAgentAuthorNameSql(alias)}, esa.display_name, u.name) AS author_name,
           esa.service_id AS external_service_id`,
        joins: `LEFT JOIN users AS u
        ON u.id = ${alias}.user_id
    LEFT JOIN external_service_agents AS esa
        ON esa.id = ${alias}.external_agent_id`,
    };
}

const MESSAGE_AUTHOR = chatMessageAuthorSql("m");

// $1 room id. The room's messages in order, with their authors.
export const ROOM_TRANSCRIPT_SQL = `
    SELECT m.id,
           m.user_id AS uid,
           ${MESSAGE_AUTHOR.columns},
           m.content,
           m.content_type,
           m.created_at AS stime,
           m.parent_id,
           m.item_instance_id
    FROM chat_messages AS m
    ${MESSAGE_AUTHOR.joins}
    WHERE m.chat_room_id = $1
    ORDER BY m.created_at ASC, m.id ASC
`;

/**
 * A room's transcript: `{ id, uid, author_role, author_name,
 * external_service_id, content, content_type, stime, parent_id,
 * item_instance_id }` per message, oldest first. Every author's name is
 * included; a student's view masks peers (helpers/peer-names.js).
 *
 * @param {number|string} chatRoomId
 * @param {{ query?: Function }} [dependencies]
 * @returns {Promise<Object[]>}
 */
export async function getRoomTranscript(chatRoomId, { query = rpg2.execSQL } = {}) {
    return query({
        sql:       ROOM_TRANSCRIPT_SQL,
        dbcon:     config.dbconnString,
        sqlParams: [Number(chatRoomId)],
    });
}

// The fields of a transcript row the legacy chat route answers with: those
// it had before rooms, and `content_type`, so that a client never renders a
// plain text message, such as the placeholder of a redacted one, as
// Markdown.
const LEGACY_TRANSCRIPT_FIELDS = Object.freeze([
    "id", "uid", "author_role", "author_name", "external_service_id", "content", "stime",
    "parent_id", "content_type",
]);

/**
 * A transcript row as `GET /groups/:group_id/question/:question_id/chat_messages`
 * answers it: the fields that route had before rooms, with `content_type`.
 * #1380 removes it with the route.
 *
 * @param {Object} row
 * @returns {Object}
 */
export function legacyTranscriptRow(row) {
    return Object.fromEntries(LEGACY_TRANSCRIPT_FIELDS.map(field => [field, row[field] ?? null]));
}
