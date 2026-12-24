import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";

// Responses with their history (#1372, epic #1364, roadmap #1294 decision
// "Response history"). `responses` (V56) is append-only: each submission is a
// row with an `iteration`, from 1, per item instance and participant, and
// `(item_instance_id, user_id, iteration)` is unique.
//
// - A submission inserts `iteration = max + 1`, in a transaction that first
//   reads the participant's latest row for the item instance.
// - An identical resubmission, whose normalized body (as the item type
//   registry returns it) and `item_revision` equal the latest row's, inserts
//   nothing and returns that row. An answer to a corrected item (a higher
//   revision) is a new iteration even with the same body.
// - Two concurrent submissions read the same latest row, and the second
//   insert fails on the unique constraint once the first commits. The
//   transaction is then rolled back and tried again, up to
//   MAX_RESPONSE_STORE_ATTEMPTS times: the retry reads the row the other one
//   stored, so it returns it when the bodies are the same, and inserts the
//   next iteration otherwise.
//
// - The transaction first locks the item instance FOR SHARE while it is not
//   superseded (LOCK_CURRENT_ITEM_INSTANCE_SQL, #1430). A phase restart
//   supersedes the instance with an UPDATE that this lock conflicts with, so
//   the two serialize: a response that locked first is stored before the
//   restart supersedes its instance, and one that waits finds the instance
//   superseded and stores nothing (ItemSupersededError). A response is never
//   stored on an instance already superseded.
//
// The row stores the instance's revision as `item_revision` and, as
// `group_id`, the participant's group in the item's phase, or NULL when they
// have none (an individual phase, or a student who joined after the groups
// were formed, #930).

export const RESPONSE_ITERATION_CONSTRAINT = "responses_item_instance_user_iteration_key";
export const MAX_RESPONSE_STORE_ATTEMPTS = 5;

/** The route-level code of a response to a superseded item instance. */
export const ITEM_SUPERSEDED_CODE = "ITEM_SUPERSEDED";

/**
 * The item instance answered was superseded by a phase restart before the
 * response could be stored. Nothing was stored.
 */
export class ItemSupersededError extends Error {
    constructor(itemInstanceId) {
        super(`Item instance ${itemInstanceId} is superseded.`);
        this.name = "ItemSupersededError";
        this.code = ITEM_SUPERSEDED_CODE;
        this.itemInstanceId = itemInstanceId;
    }
}

// $1 item instance id. Locks the instance while it is not superseded; no row
// once a restart superseded it, also after waiting for that restart's
// commit, since READ COMMITTED checks the condition again on the row the
// restart left.
export const LOCK_CURRENT_ITEM_INSTANCE_SQL = `
    SELECT id
    FROM item_instances
    WHERE id = $1
      AND superseded_at IS NULL
    FOR SHARE
`;

const RESPONSE_COLUMNS = `id, item_instance_id, user_id, group_id, response_schema, body,
           item_revision, iteration, submitted_at`;

// $1 item instance id, $2 user id. The participant's latest response to the
// item instance; no row before the first one.
export const LATEST_RESPONSE_SQL = `
    SELECT ${RESPONSE_COLUMNS}
    FROM responses
    WHERE item_instance_id = $1
      AND user_id = $2
    ORDER BY iteration DESC
    LIMIT 1
`;

// $1 item instance id, $2 user id, $3 the item's phase id, $4 response
// schema, $5 body (JSON text), $6 item revision, $7 iteration.
export const INSERT_RESPONSE_SQL = `
    INSERT INTO responses (item_instance_id, user_id, group_id, response_schema, body,
                           item_revision, iteration)
    VALUES (
        $1,
        $2,
        (
            SELECT t.id
            FROM teams AS t
            INNER JOIN teamusers AS tu
                ON tu.tmid = t.id
            WHERE t.stageid = $3
              AND tu.uid = $2
            ORDER BY t.id
            LIMIT 1
        ),
        $4,
        $5::jsonb,
        $6,
        $7
    )
    RETURNING ${RESPONSE_COLUMNS}
`;

// $1 session id, $2 user id. Every response of the participant in the
// session, superseded item instances included, in phase, item and iteration
// order, with what the history shows of each item instance.
export const RESPONSE_HISTORY_SQL = `
    SELECT r.id,
           r.item_instance_id,
           r.group_id,
           r.response_schema,
           r.body,
           r.item_revision,
           r.iteration,
           r.submitted_at,
           ii.phase_id,
           st.number AS phase_number,
           ii.item_key,
           ii.item_type,
           ii.position,
           ii.revision,
           ii.superseded_at
    FROM responses AS r
    INNER JOIN item_instances AS ii
        ON ii.id = r.item_instance_id
    INNER JOIN stages AS st
        ON st.id = ii.phase_id
    WHERE ii.session_id = $1
      AND r.user_id = $2
    ORDER BY st.number, ii.position, ii.id, r.iteration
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

function nullableId(value) {
    return value === null || value === undefined ? null : Number(value);
}

/**
 * Whether two JSON values are equal, whatever the order of their objects'
 * keys (PostgreSQL returns a jsonb object's keys in its own order).
 * @param {unknown} left
 * @param {unknown} right
 * @returns {boolean}
 */
export function sameJson(left, right) {
    if (left === right) {
        return true;
    }
    if (Array.isArray(left) || Array.isArray(right)) {
        return Array.isArray(left) && Array.isArray(right)
            && left.length === right.length
            && left.every((value, index) => sameJson(value, right[index]));
    }
    if (!left || !right || typeof left !== "object" || typeof right !== "object") {
        return false;
    }
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return leftKeys.length === rightKeys.length
        && leftKeys.every(key => Object.hasOwn(right, key) && sameJson(left[key], right[key]));
}

/**
 * A `responses` row as the application passes it around.
 * @param {Object} row
 */
export function storedResponse(row) {
    return {
        id:             Number(row.id),
        itemInstanceId: Number(row.item_instance_id),
        userId:         Number(row.user_id),
        groupId:        nullableId(row.group_id),
        responseSchema: row.response_schema,
        body:           parseJson(row.body),
        itemRevision:   Number(row.item_revision),
        iteration:      Number(row.iteration),
        submittedAt:    row.submitted_at,
    };
}

function isIterationConflict(error) {
    return error?.code === "23505" && error?.constraint === RESPONSE_ITERATION_CONSTRAINT;
}

async function defaultConnect() {
    const db = await rpg2.getDBInstance(config.dbconnString);
    return db.connect();
}

/**
 * Stores a participant's validated response to an item instance as its next
 * iteration, or returns their latest one when it is identical.
 *
 * @param {Object} submission
 * @param {{ id: number, phaseId: number, revision: number }} submission.itemInstance
 * @param {number} submission.userId
 * @param {string} submission.responseSchema - As the registry returned it.
 * @param {Object} submission.body - The normalized body the registry returned.
 * @param {Object} [dependencies]
 * @param {() => Promise<{query: Function, release: Function}>} [dependencies.connect]
 *        Checks out a `pg` client for the transaction.
 * @param {number} [dependencies.maxAttempts]
 * @returns {Promise<{ response: Object, created: boolean }>} `response` is a
 *          storedResponse(); `created` is false for an identical resubmission.
 * @throws {ItemSupersededError} When the item instance is superseded, or does
 *         not exist; nothing is stored.
 * @throws The last unique violation once every attempt hit it, and any other
 *         database error at once.
 */
export async function storeResponse({ itemInstance, userId, responseSchema, body }, {
    connect = defaultConnect,
    maxAttempts = MAX_RESPONSE_STORE_ATTEMPTS,
} = {}) {
    for (let attempt = 1; ; attempt += 1) {
        const client = await connect();
        try {
            await client.query("BEGIN");
            const { rows: [current] } = await client.query(LOCK_CURRENT_ITEM_INSTANCE_SQL,
                [itemInstance.id]);
            if (!current) {
                throw new ItemSupersededError(itemInstance.id);
            }
            const { rows: [latest] } = await client.query(LATEST_RESPONSE_SQL,
                [itemInstance.id, userId]);
            if (latest
                && Number(latest.item_revision) === Number(itemInstance.revision)
                && sameJson(parseJson(latest.body), body)) {
                await client.query("COMMIT");
                return { response: storedResponse(latest), created: false };
            }

            const iteration = latest ? Number(latest.iteration) + 1 : 1;
            const { rows: [inserted] } = await client.query(INSERT_RESPONSE_SQL, [
                itemInstance.id,
                userId,
                itemInstance.phaseId,
                responseSchema,
                JSON.stringify(body),
                itemInstance.revision,
                iteration,
            ]);
            await client.query("COMMIT");
            return { response: storedResponse(inserted), created: true };
        } catch (error) {
            await client.query("ROLLBACK").catch(() => {});
            if (!isIterationConflict(error) || attempt >= maxAttempts) {
                throw error;
            }
        } finally {
            client.release();
        }
    }
}

/**
 * A participant's response history in an activity: every iteration of each
 * item instance they answered, superseded instances included, in phase and
 * item order (GET /activities/:session_id/users/:user_id/responses/history).
 *
 * @param {Array<Object>} rows - RESPONSE_HISTORY_SQL rows.
 * @returns {Array<Object>} One entry per item instance, with its iterations
 *          from the first.
 */
export function responseHistoryItems(rows) {
    const items = new Map();
    for (const row of rows) {
        const itemInstanceId = Number(row.item_instance_id);
        if (!items.has(itemInstanceId)) {
            items.set(itemInstanceId, {
                itemInstanceId,
                phaseId:      Number(row.phase_id),
                phaseNumber:  Number(row.phase_number),
                itemKey:      row.item_key,
                itemType:     row.item_type,
                position:     Number(row.position),
                revision:     Number(row.revision),
                supersededAt: row.superseded_at ?? null,
                responses:    [],
            });
        }
        items.get(itemInstanceId).responses.push({
            responseId:     Number(row.id),
            iteration:      Number(row.iteration),
            itemRevision:   Number(row.item_revision),
            responseSchema: row.response_schema,
            body:           parseJson(row.body),
            groupId:        nullableId(row.group_id),
            submittedAt:    row.submitted_at,
        });
    }
    return [...items.values()];
}

/**
 * Reads a participant's response history in a session (responseHistoryItems).
 * @param {number} sessionId
 * @param {number} userId
 * @param {Object} [dependencies]
 * @param {Function} [dependencies.query=rpg2.execSQL]
 * @returns {Promise<Array<Object>>}
 */
export async function readResponseHistory(sessionId, userId, { query = rpg2.execSQL } = {}) {
    const rows = await query({
        dbcon:     config.dbconnString,
        sql:       RESPONSE_HISTORY_SQL,
        sqlParams: [rpg2.param("plain", sessionId), rpg2.param("plain", userId)],
    });
    return responseHistoryItems(rows);
}
