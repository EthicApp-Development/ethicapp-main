import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";
import { designPhaseByNumber } from "./activity-design.js";
import { SESSION_ITEM_INSTANCES_SQL } from "./student-item-state.js";

// The items of an activity's phases as the teacher's APIs give them (#1374,
// epic #1364): GET /activities/:session_id/descriptor and
// GET /activities/:session_id/phases.
//
// A phase (`stages` row) is mapped by its number to the phase of the
// activity's design snapshot (`snapshot.phases[number - 1]`, #1368), which
// gives its key, and its items are the item instances materialized when it
// started (#1371) that are not superseded, in their order. Each item is
//
//     { itemInstanceId, itemKey, itemType, position, definitionSchema,
//       definition, revision }
//
// with `position` from 0, as stored. Each phase also lists its groups' chat
// rooms (`chat_rooms`, #1373), one per group, the open one or else the
// latest closed one (the rule of getLatestRoom, helpers/chat-rooms.js):
//
//     { chatRoomId, groupId, closed }
//
// so the dashboard can join the message counts of GET /phases/:id/message_count
// (`chatRoomId`, `groupId`) with the groups (#1378).

// $1 session id. The room each group of each phase of the session reads.
export const SESSION_CHAT_ROOMS_SQL = `
    SELECT DISTINCT ON (r.phase_id, r.group_id)
           r.id,
           r.phase_id,
           r.group_id,
           r.closed_at
    FROM chat_rooms AS r
    WHERE r.session_id = $1
    ORDER BY r.phase_id, r.group_id, (r.closed_at IS NULL) DESC, r.opened_at DESC, r.id DESC
`;

function parseJson(value) {
    if (typeof value === "string") {
        try {
            return JSON.parse(value);
        } catch {
            return null;
        }
    }
    return value ?? null;
}

/**
 * An item instance row (SESSION_ITEM_INSTANCES_SQL) as the teacher's APIs
 * give it.
 * @param {Object} row
 */
export function teacherPhaseItem(row) {
    return {
        itemInstanceId:   Number(row.id),
        itemKey:          row.item_key,
        itemType:         row.item_type,
        position:         Number(row.position),
        definitionSchema: row.definition_schema,
        definition:       parseJson(row.definition),
        revision:         Number(row.revision),
    };
}

/**
 * The items of each phase, by phase id, in their order.
 * @param {Array<Object>} rows SESSION_ITEM_INSTANCES_SQL rows.
 * @returns {Map<number, Array<Object>>}
 */
export function itemsByPhaseId(rows) {
    const items = new Map();
    for (const row of rows ?? []) {
        const phaseId = Number(row.phase_id);
        if (!items.has(phaseId)) {
            items.set(phaseId, []);
        }
        items.get(phaseId).push(teacherPhaseItem(row));
    }
    return items;
}

/**
 * The chat rooms of each phase, by phase id, in group order.
 * @param {Array<Object>} rows SESSION_CHAT_ROOMS_SQL rows.
 * @returns {Map<number, Array<{ chatRoomId: number, groupId: number,
 *     closed: boolean }>>}
 */
export function chatRoomsByPhaseId(rows) {
    const rooms = new Map();
    for (const row of rows ?? []) {
        const phaseId = Number(row.phase_id);
        if (!rooms.has(phaseId)) {
            rooms.set(phaseId, []);
        }
        rooms.get(phaseId).push({
            chatRoomId: Number(row.id),
            groupId:    Number(row.group_id),
            closed:     row.closed_at != null,
        });
    }
    for (const phaseRooms of rooms.values()) {
        phaseRooms.sort((left, right) => left.groupId - right.groupId);
    }
    return rooms;
}

/**
 * What a phase adds from the generic model: its key in the design snapshot
 * (null when the snapshot has no phase at its number), its items and its
 * groups' chat rooms.
 * @param {{ id: number|string, number: number|string }} stage
 * @param {Object|null} design The activity's design snapshot.
 * @param {{ items: Map<number, Array<Object>>, chatRooms: Map<number, Array<Object>> }} model
 *        readSessionPhaseModel().
 * @returns {{ phaseKey: string|null, items: Array<Object>, chatRooms: Array<Object> }}
 */
export function genericPhaseView(stage, design, { items, chatRooms }) {
    const designPhase = designPhaseByNumber(design, stage.number);
    return {
        phaseKey:  typeof designPhase?.key === "string" ? designPhase.key : null,
        items:     items.get(Number(stage.id)) ?? [],
        chatRooms: chatRooms.get(Number(stage.id)) ?? [],
    };
}

// --- Legacy fields (#1378 stops reading them, #1380 removes them) ----------

/**
 * The descriptor's `phases[].questions`, which the AngularJS dashboard reads
 * (dashboard-data-joiners.js, response-detail.js, the phase table
 * directives): one per item, with `id` the item instance id (the `did` of
 * the responses), `number` and `order` its position from 1, and for a
 * semantic differential its `justify` and `range`, with the question's text
 * and poles, which a v2 snapshot no longer holds as v1 `questions`.
 * @param {Array<Object>} items genericPhaseView().items.
 */
export function legacyDescriptorQuestions(items) {
    return items.map(item => ({
        id:                  item.itemInstanceId,
        number:              item.position + 1,
        order:               item.position + 1,
        justify:             item.definition?.just_required === true,
        range:               item.definition?.points ?? null,
        q_text:              item.definition?.q_text ?? null,
        q_text_content_type: item.definition?.q_text_content_type ?? null,
        l_pole:              item.definition?.l_pole ?? null,
        r_pole:              item.definition?.r_pole ?? null,
    }));
}

/**
 * Reads the items and chat rooms of a session's phases.
 * @param {number|string} sessionId
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.query=rpg2.execSQL]
 * @returns {Promise<{ items: Map<number, Array<Object>>,
 *     chatRooms: Map<number, Array<Object>> }>}
 */
export async function readSessionPhaseModel(sessionId, { query = rpg2.execSQL } = {}) {
    const read = sql => query({
        dbcon:     config.dbconnString,
        sql,
        sqlParams: [rpg2.param("plain", Number(sessionId))],
    });
    const [itemRows, roomRows] = await Promise.all([
        read(SESSION_ITEM_INSTANCES_SQL),
        read(SESSION_CHAT_ROOMS_SQL),
    ]);
    return { items: itemsByPhaseId(itemRows), chatRooms: chatRoomsByPhaseId(roomRows) };
}
