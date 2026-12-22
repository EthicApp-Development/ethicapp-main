import { resolveTextContentType } from "../../common/modules/text-content-types.js";
import {
    justificationMinimumWords,
} from "../services/item-types/semantic-differential-responses.js";

// What a student's state holds of the generic item model (#1372, epic #1364,
// roadmap #1294): the item instances of each phase, as tasks, and the latest
// iteration of the responses to them (decision "Response history"). The
// queries read only instances that are not superseded (a phase restart
// replaces them, roadmap decision 2), and a response's latest iteration per
// item instance and participant.
//
// Legacy fields (#1377 removes them). The student app still reads the names
// of the v1 semantic differential state: a task's `id`, `title`, `leftPole`,
// `rightPole`, `numValues`, `requiresJustification` and `minWordCount`, and a
// response's `taskId`, `selection`, `justification` and `timestamp`. Each
// entry carries them next to the generic fields, so the app keeps working
// until it renders items by type (#1377), and #1380 removes the rest of the
// v1 model. A task's `id` and a response's `taskId` are now the item instance
// id, which is also the `questionId` the app posts (activities-student.js).

// $1 session id. The session's item instances that are not superseded, with
// their phase's number, in phase and item order.
export const SESSION_ITEM_INSTANCES_SQL = `
    SELECT ii.id,
           ii.phase_id,
           st.number AS phase_number,
           ii.item_key,
           ii.position,
           ii.item_type,
           ii.definition_schema,
           ii.definition,
           ii.revision
    FROM item_instances AS ii
    INNER JOIN stages AS st
        ON st.id = ii.phase_id
    WHERE ii.session_id = $1
      AND ii.superseded_at IS NULL
    ORDER BY st.number, ii.position, ii.id
`;

// $1 phase id. The phase's item instances that are not superseded, in order.
export const PHASE_ITEM_INSTANCES_SQL = `
    SELECT ii.id,
           ii.phase_id,
           st.number AS phase_number,
           ii.item_key,
           ii.position,
           ii.item_type,
           ii.definition_schema,
           ii.definition,
           ii.revision
    FROM item_instances AS ii
    INNER JOIN stages AS st
        ON st.id = ii.phase_id
    WHERE ii.phase_id = $1
      AND ii.superseded_at IS NULL
    ORDER BY ii.position, ii.id
`;

// $1 session id, $2 user id. The participant's latest iteration of the
// response to each item instance of the session that is not superseded.
export const SESSION_LATEST_RESPONSES_SQL = `
    SELECT DISTINCT ON (r.item_instance_id)
           st.number AS phase_number,
           ii.phase_id,
           ii.position,
           ii.item_type,
           r.id,
           r.item_instance_id,
           r.response_schema,
           r.body,
           r.item_revision,
           r.iteration,
           r.submitted_at
    FROM responses AS r
    INNER JOIN item_instances AS ii
        ON ii.id = r.item_instance_id
    INNER JOIN stages AS st
        ON st.id = ii.phase_id
    WHERE ii.session_id = $1
      AND ii.superseded_at IS NULL
      AND r.user_id = $2
    ORDER BY r.item_instance_id, r.iteration DESC
`;

// $1 session id, $2 user id. In each phase of the session where the
// participant has a group, the latest iteration of each other member's
// response to each item instance of that phase that is not superseded, with
// what peerOfResponse() needs to name the member (peer-names.js, #1199).
export const SESSION_PEER_LATEST_RESPONSES_SQL = `
    SELECT DISTINCT ON (r.item_instance_id, r.user_id)
           st.number AS phase_number,
           ii.phase_id,
           ii.position,
           ii.item_type,
           r.id,
           r.item_instance_id,
           r.body,
           r.iteration,
           r.submitted_at,
           peer.uid AS peer_id,
           u.name AS peer_name,
           peer.anon_mask AS peer_anonymity,
           st.anon AS phase_anonymous
    FROM teamusers AS own
    INNER JOIN teams AS t
        ON t.id = own.tmid
    INNER JOIN stages AS st
        ON st.id = t.stageid
    INNER JOIN teamusers AS peer
        ON peer.tmid = t.id
       AND peer.uid <> own.uid
    INNER JOIN users AS u
        ON u.id = peer.uid
    INNER JOIN item_instances AS ii
        ON ii.phase_id = st.id
       AND ii.superseded_at IS NULL
    INNER JOIN responses AS r
        ON r.item_instance_id = ii.id
       AND r.user_id = peer.uid
    WHERE st.sesid = $1
      AND own.uid = $2
    ORDER BY r.item_instance_id, r.user_id, r.iteration DESC
`;

/**
 * $1 session id, $2 phase numbers (integer[]). The item instances, not
 * superseded, of the session's phases with those numbers.
 */
export const PHASES_ITEM_INSTANCES_BY_NUMBER_SQL = `
    SELECT ii.id,
           ii.phase_id,
           st.number AS phase_number,
           ii.item_key,
           ii.position,
           ii.item_type,
           ii.definition_schema,
           ii.definition,
           ii.revision
    FROM item_instances AS ii
    INNER JOIN stages AS st
        ON st.id = ii.phase_id
    WHERE st.sesid = $1
      AND st.number = ANY($2::integer[])
      AND ii.superseded_at IS NULL
    ORDER BY st.number, ii.position, ii.id
`;

/**
 * $1 session id, $2 phase numbers (integer[]), $3 user ids (integer[]). The
 * latest iteration of each listed participant's response to each item
 * instance of those phases that is not superseded.
 */
export const PHASES_LATEST_RESPONSES_BY_NUMBER_SQL = `
    SELECT DISTINCT ON (r.item_instance_id, r.user_id)
           st.number AS phase_number,
           r.user_id,
           r.item_instance_id,
           r.body,
           r.iteration,
           r.submitted_at
    FROM responses AS r
    INNER JOIN item_instances AS ii
        ON ii.id = r.item_instance_id
    INNER JOIN stages AS st
        ON st.id = ii.phase_id
    WHERE st.sesid = $1
      AND st.number = ANY($2::integer[])
      AND ii.superseded_at IS NULL
      AND r.user_id = ANY($3::integer[])
    ORDER BY r.item_instance_id, r.user_id, r.iteration DESC
`;

// --- Legacy fields (#1377 removes them) --------------------------------------

// The v1 names the student app reads, by item type. Only the semantic
// differential runs today (epic #1364); another type gets the generic fields
// only.
const LEGACY_FIELDS_BY_ITEM_TYPE = Object.freeze({
    "semantic-differential": Object.freeze({
        task: definition => ({
            title:                 definition?.q_text ?? "",
            titleContentType:      resolveTextContentType(definition?.q_text_content_type),
            leftPole:              definition?.l_pole ?? "",
            rightPole:             definition?.r_pole ?? "",
            requiresJustification: definition?.just_required === true,
            numValues:             definition?.points ?? null,
            // The minimum applies only with its flag (#1366).
            minWordCount:          definition ? justificationMinimumWords(definition) : 0,
        }),
        response: body => ({
            selection:     body?.value ?? null,
            justification: body?.justification ?? null,
        }),
    }),
});

function legacyFields(itemType) {
    return Object.hasOwn(LEGACY_FIELDS_BY_ITEM_TYPE, itemType ?? "")
        ? LEGACY_FIELDS_BY_ITEM_TYPE[itemType]
        : null;
}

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

// --- Shapes ------------------------------------------------------------------

/**
 * A task of a student's state: an item instance row of the queries above.
 * `order` counts from 1, as `differential.orden` did, and is what the
 * previous responses of a phase are matched by in the student app.
 * @param {Object} row
 * @returns {Object}
 */
export function studentTask(row) {
    const id = Number(row.id);
    const definition = parseJson(row.definition);
    return {
        // Legacy: the task id is the item instance id (#1377).
        id,
        itemInstanceId:   id,
        itemKey:          row.item_key,
        itemType:         row.item_type,
        definitionSchema: row.definition_schema,
        definition,
        revision:         Number(row.revision),
        order:            Number(row.position) + 1,
        ...legacyFields(row.item_type)?.task(definition),
    };
}

/**
 * A response of a student's state: the latest iteration of their response to
 * an item instance (SESSION_LATEST_RESPONSES_SQL).
 * @param {Object} row
 * @returns {Object}
 */
export function studentResponse(row) {
    const itemInstanceId = Number(row.item_instance_id);
    const body = parseJson(row.body);
    return {
        // Legacy: the task id is the item instance id (#1377).
        taskId:         itemInstanceId,
        itemInstanceId,
        responseId:     Number(row.id),
        iteration:      Number(row.iteration),
        itemRevision:   Number(row.item_revision),
        responseSchema: row.response_schema,
        body,
        submittedAt:    row.submitted_at,
        // Legacy name of submittedAt (#1377).
        timestamp:      row.submitted_at,
        ...legacyFields(row.item_type)?.response(body),
    };
}

/**
 * The blank response current_phase_state lists for each task, as the v1
 * response factory built it for a semantic differential (#1377 removes it:
 * the state of a phase without a participant has no responses).
 * @param {Object} task - A studentTask().
 * @param {number} [now]
 * @returns {Object}
 */
export function blankStudentResponse(task, now = Date.now()) {
    return {
        taskId:         task.id,
        itemInstanceId: task.itemInstanceId,
        iteration:      0,
        comment:        "",
        sel:            0,
        did:            0,
        stime:          now,
    };
}

/**
 * A peer's response of a student's state (SESSION_PEER_LATEST_RESPONSES_SQL),
 * with `peer` as peerOfResponse() gives it.
 * @param {Object} row
 * @param {Object} peer
 * @returns {Object}
 */
export function peerStudentResponse(row, peer) {
    const itemInstanceId = Number(row.item_instance_id);
    const body = parseJson(row.body);
    return {
        taskId:      itemInstanceId,
        itemInstanceId,
        iteration:   Number(row.iteration),
        body,
        submittedAt: row.submitted_at,
        timestamp:   row.submitted_at,
        ...legacyFields(row.item_type)?.response(body),
        peer,
    };
}

/**
 * The phases of a group's previous responses (getCachedPreviousGroupResponses):
 * each requested phase that exists, with its item instances as tasks and the
 * latest response of each listed participant to each.
 *
 * @param {Array<{phase_id, phase_number}>} phaseRows
 * @param {Array<Object>} itemRows - PHASES_ITEM_INSTANCES_BY_NUMBER_SQL rows.
 * @param {Array<Object>} responseRows - PHASES_LATEST_RESPONSES_BY_NUMBER_SQL rows.
 * @param {Object<number, {name, anonMask, isSelf}>} participantsByUserId
 * @returns {Array<{phaseId, phaseNumber, tasks}>}
 */
export function previousGroupPhases(phaseRows, itemRows, responseRows, participantsByUserId) {
    const phasesByNumber = new Map(phaseRows.map(row => [Number(row.phase_number), {
        phaseId:     Number(row.phase_id),
        phaseNumber: Number(row.phase_number),
        tasks:       [],
    }]));

    const tasksById = new Map();
    for (const row of itemRows) {
        const phase = phasesByNumber.get(Number(row.phase_number));
        if (!phase) {
            continue;
        }
        const { id, ...task } = studentTask(row);
        const entry = { taskId: id, ...task, responses: [] };
        phase.tasks.push(entry);
        tasksById.set(id, entry);
    }

    for (const row of responseRows) {
        const task = tasksById.get(Number(row.item_instance_id));
        const author = participantsByUserId[Number(row.user_id)];
        if (!task || !author) {
            continue;
        }
        const body = parseJson(row.body);
        const legacy = legacyFields(task.itemType)?.response(body);
        task.responses.push({
            userId:      Number(row.user_id),
            authorName:  author.name,
            anonMask:    author.anonMask,
            isSelf:      author.isSelf,
            iteration:   Number(row.iteration),
            body,
            submittedAt: row.submitted_at,
            timestamp:   row.submitted_at,
            ...legacy,
            ...(legacy ? { justification: legacy.justification ?? "" } : {}),
        });
    }

    for (const phase of phasesByNumber.values()) {
        phase.tasks.sort((left, right) => left.order - right.order);
        for (const task of phase.tasks) {
            task.responses.sort((left, right) => left.userId - right.userId);
        }
    }
    return [...phasesByNumber.values()].sort((left, right) => left.phaseNumber - right.phaseNumber);
}

/**
 * Groups rows by phase number: `{ [phaseNumber]: [shape(row), ...] }`, in
 * phase and item order.
 * @param {Array<Object>} rows - Rows with `phase_number` and `position`.
 * @param {(row: Object) => Object} shape
 */
export function byPhaseNumber(rows, shape) {
    const sorted = [...rows].sort((left, right) => (
        Number(left.phase_number) - Number(right.phase_number)
        || Number(left.position) - Number(right.position)
        || Number(left.item_instance_id ?? left.id) - Number(right.item_instance_id ?? right.id)
    ));
    const grouped = {};
    for (const row of sorted) {
        const number = Number(row.phase_number);
        (grouped[number] ??= []).push(shape(row));
    }
    return grouped;
}

/**
 * The numbers of the phases whose responses a design phase shows
 * (`prevPhasesResponse`): an `ethicapp-design/v2` phase names them by key,
 * which this maps to the number (from 1) of the design's phase with that
 * key; a v1 phase already names them by number. Unknown keys and numbers
 * that are not positive integers are left out.
 * @param {Object|null} design
 * @param {Object|null} phaseDesign
 * @returns {number[]}
 */
export function previousResponsePhaseNumbers(design, phaseDesign) {
    const entries = Array.isArray(phaseDesign?.prevPhasesResponse)
        ? phaseDesign.prevPhasesResponse
        : [];
    const phases = Array.isArray(design?.phases) ? design.phases : [];
    const numbers = entries.map((entry) => {
        if (typeof entry === "string" && !/^\d+$/u.test(entry)) {
            const index = phases.findIndex(phase => phase?.key === entry);
            return index >= 0 ? index + 1 : null;
        }
        // Legacy: a v1 phase's numbers; #1380 removes this branch.
        const number = Number(entry);
        return Number.isSafeInteger(number) && number > 0 ? number : null;
    });
    return [...new Set(numbers.filter(number => number !== null))];
}
