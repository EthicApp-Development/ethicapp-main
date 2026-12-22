import {
    ItemTypeRuntimeError,
    RUNTIME_ERROR_CODES,
    responseStatistics as registryResponseStatistics,
} from "../services/item-types/index.js";
import { teacherPhaseItem } from "./teacher-activity-items.js";

// The statistics of a phase's items (#1374, epic #1364), for
// GET /phases/:id/stats. Each item instance of the phase that is not
// superseded gets the item type registry's `responseStatistics`
// (services/item-types/), which takes response bodies and does not
// de-duplicate them: it gets one body per participant, the latest iteration
// of their response (roadmap #1294, decision "Response history"; review of
// wave 1). The query keeps one row per item instance and participant, and
// latestBodiesByItem() keeps the highest iteration again, so a repeated row
// cannot count a participant twice.

// $1 phase id. The latest iteration of each participant's response to each
// item instance of the phase that is not superseded.
export const PHASE_LATEST_RESPONSE_BODIES_SQL = `
    SELECT DISTINCT ON (r.item_instance_id, r.user_id)
           r.item_instance_id,
           r.user_id,
           r.iteration,
           r.body
    FROM responses AS r
    INNER JOIN item_instances AS ii
        ON ii.id = r.item_instance_id
    WHERE ii.phase_id = $1
      AND ii.superseded_at IS NULL
    ORDER BY r.item_instance_id, r.user_id, r.iteration DESC
`;

// $1 phase id. How many students the phase's session has: the responses
// each item expects.
export const PHASE_EXPECTED_RESPONSES_SQL = `
    SELECT COUNT(*) AS student_count
    FROM sesusers AS su
    INNER JOIN users AS u
        ON su.uid = u.id
    WHERE su.sesid = (SELECT sesid FROM stages WHERE id = $1)
      AND u.role = 'A'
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
 * One body per item instance and participant: the body of the highest
 * iteration.
 * @param {Array<Object>} rows PHASE_LATEST_RESPONSE_BODIES_SQL rows.
 * @returns {Map<number, Array<Object>>} The bodies by item instance id.
 */
export function latestBodiesByItem(rows) {
    const latest = new Map();
    for (const row of rows ?? []) {
        const key = `${Number(row.item_instance_id)}:${Number(row.user_id)}`;
        const kept = latest.get(key);
        if (!kept || Number(row.iteration) > Number(kept.iteration)) {
            latest.set(key, row);
        }
    }
    const bodies = new Map();
    for (const row of latest.values()) {
        const itemInstanceId = Number(row.item_instance_id);
        if (!bodies.has(itemInstanceId)) {
            bodies.set(itemInstanceId, []);
        }
        bodies.get(itemInstanceId).push(parseJson(row.body));
    }
    return bodies;
}

// The registry's codes of an item type that has no statistics to give: one
// it does not know, or one that is not available (a rankable list, until its
// epic). Its items get `statistics: null`, so one such item does not fail
// the whole phase's answer.
const NO_STATISTICS_CODES = new Set([
    RUNTIME_ERROR_CODES.UNKNOWN_TYPE,
    RUNTIME_ERROR_CODES.UNAVAILABLE_TYPE,
]);

function itemStatistics(responseStatistics, request) {
    try {
        return responseStatistics(request);
    } catch (error) {
        if (error instanceof ItemTypeRuntimeError && NO_STATISTICS_CODES.has(error.code)) {
            return null;
        }
        throw error;
    }
}

/**
 * The answer of GET /phases/:id/stats.
 *
 *     {
 *       phaseId,
 *       expectedResponsesPerQuestion,  // the session's students
 *       items: [{ itemInstanceId, itemKey, itemType, position, statistics }],
 *     }
 *
 * `statistics` is null for an item whose type has none (NO_STATISTICS_CODES);
 * an invalid definition still throws.
 *
 * @param {Object} args
 * @param {number} args.phaseId
 * @param {number} args.expectedResponses
 * @param {Array<Object>} args.itemRows PHASE_ITEM_INSTANCES_SQL rows
 *        (helpers/student-item-state.js).
 * @param {Array<Object>} args.responseRows PHASE_LATEST_RESPONSE_BODIES_SQL rows.
 * @param {Function} [args.responseStatistics] The registry's.
 */
export function phaseStatistics({
    phaseId,
    expectedResponses,
    itemRows,
    responseRows,
    responseStatistics = registryResponseStatistics,
}) {
    const bodies = latestBodiesByItem(responseRows);
    const items = (itemRows ?? []).map((row) => {
        const item = teacherPhaseItem(row);
        return {
            itemInstanceId: item.itemInstanceId,
            itemKey:        item.itemKey,
            itemType:       item.itemType,
            position:       item.position,
            statistics:     itemStatistics(responseStatistics, {
                itemType:   item.itemType,
                definition: item.definition,
                responses:  bodies.get(item.itemInstanceId) ?? [],
            }),
        };
    });
    return {
        phaseId:                      Number(phaseId),
        expectedResponsesPerQuestion: Number(expectedResponses),
        items,
    };
}
