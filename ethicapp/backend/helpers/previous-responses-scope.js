import * as config from "../config/database.config.js";
import * as rpg2 from "../db/rest-pg-2.js";

// The phases whose group responses a participant may read from a phase
// (`GET /phases/:id/user_group/:user_id/previous_responses`): the earlier
// phases the phase was configured to show, `stages.prev_ans`. Phase start
// stores it as a JSON array of phase numbers (previousPhaseNumbers() in
// helpers/phase-start-helper.js, #1390); phases started by the dashboard
// before that stored the v1 design's `prevPhasesResponse`, also numbers. The
// client's request is intersected with it, so a participant never reads the
// answers of the current phase or a later one, nor of an earlier phase the
// design does not show.

// $1 phase id. The phase's number and its stored previous phases.
export const PHASE_PREVIOUS_ANSWERS_SQL = `
    SELECT number, prev_ans
    FROM stages
    WHERE id = $1
`;

function positiveInteger(value) {
    const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
    return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/**
 * The phase numbers stored in `stages.prev_ans`: a JSON array of numbers (or
 * of numeric strings), or a comma-separated list. Anything else, NULL
 * included, gives none. Pure.
 *
 * @param {unknown} prevAns
 * @returns {number[]}
 */
export function storedPreviousPhaseNumbers(prevAns) {
    if (typeof prevAns !== "string" || prevAns.trim() === "") {
        return [];
    }
    let entries;
    try {
        entries = JSON.parse(prevAns);
    } catch {
        entries = prevAns.split(",");
    }
    if (!Array.isArray(entries)) {
        entries = [entries];
    }
    return [...new Set(entries
        .map(entry => positiveInteger(typeof entry === "string" ? entry.trim() : entry))
        .filter(number => number !== null))];
}

/**
 * The requested phase numbers a participant may read from a phase: those its
 * `prev_ans` names that come before the phase itself, in the requested
 * order. Pure.
 *
 * @param {number[]} requested - The client's phase numbers.
 * @param {{ number: number|string, prev_ans: string|null }} phase - A row of
 *     PHASE_PREVIOUS_ANSWERS_SQL.
 * @returns {number[]}
 */
export function allowedPreviousPhaseNumbers(requested, phase) {
    const phaseNumber = positiveInteger(phase?.number);
    if (phaseNumber === null || !Array.isArray(requested)) {
        return [];
    }
    const configured = new Set(storedPreviousPhaseNumbers(phase.prev_ans)
        .filter(number => number < phaseNumber));
    return [...new Set(requested)].filter(number => configured.has(number));
}

/**
 * allowedPreviousPhaseNumbers() for phase `phaseId`, read from the database;
 * none for an unknown phase.
 *
 * @param {number} phaseId
 * @param {number[]} requested
 * @param {{ query?: Function }} [dependencies] - Replaced in tests.
 * @returns {Promise<number[]>}
 */
export async function loadAllowedPreviousPhaseNumbers(phaseId, requested,
    { query = rpg2.execSQL } = {}) {
    const rows = await query({
        sql:       PHASE_PREVIOUS_ANSWERS_SQL,
        dbcon:     config.dbconnString,
        sqlParams: [Number(phaseId)],
    });
    return rows.length > 0 ? allowedPreviousPhaseNumbers(requested, rows[0]) : [];
}
