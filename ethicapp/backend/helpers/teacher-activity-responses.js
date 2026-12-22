// The participants' responses as the teacher's APIs give them (#1374, epic
// #1364): GET /activities/:session_id/responses, GET /groups/:group_id/responses
// and the `onResponseSubmitted` socket notification.
//
// They read the latest iteration of each participant's response to each item
// instance (roadmap #1294, decision "Response history"), among item instances
// that are not superseded; every iteration is in the participant's history
// (GET /activities/:session_id/users/:user_id/responses/history). A response
// is
//
//     { itemInstanceId, itemKey, userId, groupId, body, iteration, submittedAt }
//
// where `groupId` is the participant's group in the item's phase when they
// answered (null in an individual phase), and `body` follows the item type's
// response schema (for a semantic differential, `{ value, justification? }`).

// $1 session id. The latest iteration of each participant's response to each
// item instance of the session that is not superseded, in phase, participant
// and item order.
export const SESSION_TEACHER_RESPONSES_SQL = `
    SELECT latest.*
    FROM (
        SELECT DISTINCT ON (r.item_instance_id, r.user_id)
               r.item_instance_id,
               r.user_id,
               r.group_id,
               r.body,
               r.iteration,
               r.submitted_at,
               ii.item_key,
               ii.position,
               ii.phase_id,
               st.number AS phase_number
        FROM responses AS r
        INNER JOIN item_instances AS ii
            ON ii.id = r.item_instance_id
        INNER JOIN stages AS st
            ON st.id = ii.phase_id
        WHERE ii.session_id = $1
          AND ii.superseded_at IS NULL
        ORDER BY r.item_instance_id, r.user_id, r.iteration DESC
    ) AS latest
    ORDER BY latest.phase_number, latest.user_id, latest.position, latest.item_instance_id
`;

// $1 group id, $2 phase id. One row per member of the group and item
// instance of the phase that is not superseded, with the member's latest
// response to it, or NULL response columns when they have not answered, in
// item and member order.
export const GROUP_TEACHER_RESPONSES_SQL = `
    SELECT ii.id AS item_instance_id,
           ii.item_key,
           ii.position,
           ii.phase_id,
           tu.tmid AS group_id,
           tu.uid AS user_id,
           u.name AS user_name,
           latest.body,
           latest.iteration,
           latest.submitted_at
    FROM item_instances AS ii
    INNER JOIN teamusers AS tu
        ON tu.tmid = $1
    INNER JOIN users AS u
        ON u.id = tu.uid
    LEFT JOIN LATERAL (
        SELECT r.body, r.iteration, r.submitted_at
        FROM responses AS r
        WHERE r.item_instance_id = ii.id
          AND r.user_id = tu.uid
        ORDER BY r.iteration DESC
        LIMIT 1
    ) AS latest ON TRUE
    WHERE ii.phase_id = $2
      AND ii.superseded_at IS NULL
    ORDER BY ii.position, ii.id, u.name, tu.uid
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

function nullableNumber(value) {
    return value === null || value === undefined ? null : Number(value);
}

/**
 * A response as the teacher's APIs give it.
 * @param {Object} response
 * @param {number|string} response.itemInstanceId
 * @param {string} response.itemKey
 * @param {number|string} response.userId
 * @param {number|string|null} response.groupId
 * @param {Object|string|null} response.body
 * @param {number|string|null} response.iteration
 * @param {Date|string|null} response.submittedAt
 */
export function teacherResponse({
    itemInstanceId, itemKey, userId, groupId, body, iteration, submittedAt,
}) {
    return {
        itemInstanceId: Number(itemInstanceId),
        itemKey:        itemKey ?? null,
        userId:         Number(userId),
        groupId:        nullableNumber(groupId),
        body:           parseJson(body),
        iteration:      nullableNumber(iteration),
        submittedAt:    submittedAt ?? null,
    };
}

function teacherResponseOfRow(row) {
    return teacherResponse({
        itemInstanceId: row.item_instance_id,
        itemKey:        row.item_key,
        userId:         row.user_id,
        groupId:        row.group_id,
        body:           row.body,
        iteration:      row.iteration,
        submittedAt:    row.submitted_at,
    });
}

// --- Legacy fields (#1378 stops reading them, #1380 removes them) ----------
//
// The AngularJS dashboard still reads the v1 names. Each family keeps them
// next to the generic fields, mapped from the stored row, in one function:
// the v1 question id (`did`, `questionId`) is the item instance id, its order
// (`orden`, `questionOrder`) the item's position from 1, the value (`sel`,
// `value`) the body's `value` and the justification (`comment`) the body's
// `justification`, null when there is none.

/**
 * The v1 fields of GET /activities/:session_id/responses
 * (activity-state.service.js, dashboard-data-joiners.js).
 */
function legacyResponseFields(row, response) {
    return {
        stageid: Number(row.phase_id),
        orden:   Number(row.position) + 1,
        uid:     response.userId,
        tmid:    response.groupId,
        did:     response.itemInstanceId,
        sel:     response.body?.value ?? null,
        comment: response.body?.justification ?? null,
    };
}

/**
 * The v1 fields of GET /groups/:group_id/responses
 * (sd-group-response-detail.component.js).
 */
function legacyGroupResponseFields(row, response) {
    return {
        phaseId:       Number(row.phase_id),
        questionOrder: Number(row.position) + 1,
        questionId:    response.itemInstanceId,
        value:         response.body?.value ?? null,
        comment:       response.body?.justification ?? null,
    };
}

/**
 * GET /activities/:session_id/responses: the responses grouped by phase, in
 * phase order. Each phase is `{ phaseId, phaseNumber, phase_number (v1),
 * responses }`.
 * @param {Array<Object>} rows SESSION_TEACHER_RESPONSES_SQL rows.
 */
export function teacherResponsesByPhase(rows) {
    const phases = new Map();
    for (const row of rows ?? []) {
        const phaseNumber = Number(row.phase_number);
        if (!phases.has(phaseNumber)) {
            phases.set(phaseNumber, {
                phaseId:      Number(row.phase_id),
                phaseNumber,
                phase_number: phaseNumber,
                responses:    [],
            });
        }
        const response = teacherResponseOfRow(row);
        phases.get(phaseNumber).responses.push({
            ...response,
            ...legacyResponseFields(row, response),
        });
    }
    return [...phases.values()].sort((left, right) => left.phaseNumber - right.phaseNumber);
}

/**
 * GET /groups/:group_id/responses: one entry per member and item instance,
 * with the member's name, `groupId` the group asked for, and `body`,
 * `iteration` and `submittedAt` null when the member has not answered.
 * @param {Array<Object>} rows GROUP_TEACHER_RESPONSES_SQL rows.
 */
export function teacherGroupResponses(rows) {
    return (rows ?? []).map((row) => {
        const response = teacherResponseOfRow(row);
        return {
            ...response,
            userName: row.user_name ?? null,
            ...legacyGroupResponseFields(row, response),
        };
    });
}

/**
 * The generic half of the teacher's `onResponseSubmitted` payload: the stored
 * response in the shape of GET /activities/:session_id/responses, with the
 * phase it went to. legacy-response-signals.js adds the v1 fields.
 * @param {Object} args
 * @param {number} args.phaseId
 * @param {{ itemKey: string }} args.itemInstance
 * @param {Object} args.response storedResponse() (helpers/response-store.js).
 */
export function responseSubmittedNotification({ phaseId, itemInstance, response }) {
    return {
        ...teacherResponse({ ...response, itemKey: itemInstance.itemKey }),
        phaseId: Number(phaseId),
    };
}
