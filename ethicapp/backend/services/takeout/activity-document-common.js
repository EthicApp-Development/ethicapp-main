import { getNameByCode } from "../../../common/modules/session-status.js";

/**
 * What the activity documents of both formats share: the value mappers and
 * the parts whose shape is the same in `ethicapp-activity-export/v1`
 * (activity-document.js) and `ethicapp-activity-export/v2`
 * (generic-activity-document.js): the session, the participants, a phase's
 * columns and groups, a chat message's author, the finalization. Pure
 * functions: no database, no file, no call to a service.
 *
 * Values are mapped defensively, so that a document validates whatever the
 * columns hold: a local id that is not a positive integer becomes null, an
 * unknown enum value becomes null, and an invalid time becomes null.
 */

export const ACTIVITY_EXPORT_KIND = "ethicapp_activity_export";

const TIME_MODES = new Set(["none", "soft", "hard"]);
const START_TRIGGERS = new Set(["teacher", "deadline"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The statuses of the AI service results a document lists. */
export const RESULT_STATUSES = new Set([
    "callback-received", "completed", "failed", "unknown-correlation",
]);

/**
 * A database id as a positive safe integer, or null. bigint columns arrive
 * as strings.
 * @param {unknown} value
 * @returns {number|null}
 */
export function toLocalId(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * A stored time (a Date, or a string PostgreSQL or a fake gives) as an ISO
 * 8601 instant, or null when it is missing or invalid.
 * @param {unknown} value
 * @returns {string|null}
 */
export function toIsoDateTime(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function toUuid(value) {
    const text = typeof value === "string" ? value.toLowerCase() : "";
    return UUID_PATTERN.test(text) ? text : null;
}

export function toText(value) {
    return typeof value === "string" ? value : null;
}

export function toInteger(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : null;
}

export function toBoolean(value) {
    return typeof value === "boolean" ? value : null;
}

export function oneOf(allowed, value) {
    return allowed.has(value) ? value : null;
}

export function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A stored JSON value as an object: a JSON object, or JSON text that parses
 * to one (a fake may give either). Null otherwise.
 * @param {unknown} value
 * @returns {Object|null}
 */
export function toJsonObject(value) {
    if (typeof value === "string") {
        try {
            return toJsonObject(JSON.parse(value));
        } catch {
            return null;
        }
    }
    return isPlainObject(value) ? value : null;
}

/**
 * Rows whose required ids or times are not usable cannot be described by
 * the schema; they are left out rather than invented.
 */
export function hasRequired(document, keys) {
    return keys.every(key => document[key] !== null && document[key] !== undefined);
}

/**
 * Groups rows by a key, keeping their order.
 * @template T
 * @param {T[]} rows
 * @param {(row: T) => unknown} keyOf
 * @returns {Map<unknown, T[]>}
 */
export function groupBy(rows, keyOf) {
    const groups = new Map();
    for (const row of rows) {
        const key = keyOf(row);
        if (!groups.has(key)) {
            groups.set(key, []);
        }
        groups.get(key).push(row);
    }
    return groups;
}

/** The session of an ACTIVITY_SESSIONS_SQL row. */
export function mapSession(row) {
    return {
        id:                toLocalId(row.id),
        name:              typeof row.name === "string" ? row.name : "",
        description:       toText(row.description),
        status:            getNameByCode(toInteger(row.status)),
        createdAt:         toIsoDateTime(row.created_at),
        timeMode:          TIME_MODES.has(row.time_mode) ? row.time_mode : "none",
        aiServicesEnabled: row.ai_services_enabled !== false,
        archived:          row.archived === true,
        currentPhaseId:    toLocalId(row.current_stage),
    };
}

/** A PARTICIPANTS_SQL row: no email and no device. */
export function mapParticipant(row) {
    return {
        id:              toLocalId(row.id),
        name:            typeof row.name === "string" ? row.name : "",
        gender:          typeof row.sex === "string" && row.sex.length <= 1 ? row.sex : null,
        pseudonymNumber: toLocalId(row.pseudonym_number),
        anonymized:      row.anonymized === true,
    };
}

/** The participants of PARTICIPANTS_SQL rows, without unusable ids. */
export function mapParticipants(rows) {
    return rows.map(mapParticipant).filter(participant => participant.id !== null);
}

function anonymousLetterOf(value) {
    const letter = typeof value === "string" ? value.trim() : "";
    return letter.length === 1 ? letter : null;
}

/** GROUPS_SQL rows (one per group and member) as groups with their members. */
export function mapGroups(rows) {
    const groups = new Map();
    for (const row of rows) {
        const id = toLocalId(row.id);
        if (id === null) {
            continue;
        }
        if (!groups.has(id)) {
            groups.set(id, { id, leaderId: toLocalId(row.leader), members: [] });
        }
        const participantId = toLocalId(row.member_id);
        if (participantId !== null) {
            groups.get(id).members.push({
                participantId,
                anonymousLetter: anonymousLetterOf(row.anon_mask),
            });
        }
    }
    return [...groups.values()];
}

/** The columns of a PHASES_SQL row both formats give a phase. */
export function mapPhaseColumns(row) {
    return {
        id:              toLocalId(row.id),
        number:          toInteger(row.number) ?? 0,
        mode:            typeof row.type === "string" ? row.type : "",
        anonymous:       toBoolean(row.anon),
        chat:            toBoolean(row.chat),
        previousAnswers: toText(row.prev_ans),
        instructions:    toText(row.question),
        grouping:        toText(row.grouping),
        clock:           {
            startedAt:       toIsoDateTime(row.started_at),
            startTrigger:    oneOf(START_TRIGGERS, row.start_trigger),
            durationSeconds: toLocalId(row.duration_seconds),
            endsAt:          toIsoDateTime(row.ends_at),
        },
    };
}

/**
 * Who wrote a chat message: the session's teacher, a participant, an AI
 * service's agent (no user, an agent row), or unknown. `row` has `uid`,
 * `external_agent_id`, `agent_service_id` and `agent_name`.
 * @param {Object} row
 * @param {{ id: number|null, name: string }} teacher
 */
export function chatAuthorOf(row, teacher) {
    const userId = toLocalId(row.uid);
    if (userId !== null && userId === teacher.id) {
        return { kind: "teacher", name: teacher.name };
    }
    if (userId !== null) {
        return { kind: "participant", participantId: userId };
    }
    if (toLocalId(row.external_agent_id) !== null && typeof row.agent_service_id === "string") {
        return {
            kind:      "external_agent",
            serviceId: row.agent_service_id,
            name:      typeof row.agent_name === "string" ? row.agent_name : "",
        };
    }
    return { kind: "unknown" };
}

/** The teacher of a session row, as chatAuthorOf takes it. */
export function teacherOf(session) {
    return {
        id:   toLocalId(session.creator),
        name: typeof session.teacher_name === "string" ? session.teacher_name : "",
    };
}

/** The finalization of a session row. */
export function mapFinalization(row) {
    const requestedAt = toIsoDateTime(row.pending_requested_at);
    return {
        finishedAt: toIsoDateTime(row.finished_at),
        pending:    requestedAt === null
            ? null
            : { endedPhaseId: toLocalId(row.pending_ended_phase_id), requestedAt },
    };
}
