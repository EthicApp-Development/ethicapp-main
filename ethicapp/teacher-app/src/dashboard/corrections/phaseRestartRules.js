// The restart of the phase in progress from the dashboard (epic #1414,
// #1423, wave 4 contract 26).
//
// - The confirmation counts what moves to the superseded run, from data the
//   dashboard already has: the phase's responses and the messages of its
//   chat rooms (GET /phases/:id/message_count, the open rooms the teacher
//   reads). GET /activities/:sid/responses gives the latest iteration per
//   item instance and participant, and iterations are numbered from 1 with
//   no gap (backend helpers/response-store.js), so the latest one's
//   `iteration` counts every iteration that moves (#1440). Nothing is
//   deleted; reports leave the old run out by default and include it on
//   request.
// - Every restart sends `expectedStartedAt`, the phase clock's `startedAt`,
//   so a double click, or a second dashboard, restarts the phase once: the
//   second request gets 409 PHASE_RESTARTED.
//
// Plain ES module with no AngularJS.

import { phaseResponses } from "../state/submittedResponses.js";

function positiveId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

// How many iterations a participant's latest response to an item stands
// for: its `iteration`, or 1 when it has none.
function iterationCount(response) {
    const iteration = Number(response?.iteration);
    return Number.isInteger(iteration) && iteration > 0 ? iteration : 1;
}

/**
 * What a restart of the phase moves to the superseded run: its responses,
 * every iteration of each, the participants who gave them and the messages
 * of its chat rooms.
 *
 * @param {{ descriptor?: { id: number }, chatMessageCount?: Array<Object>|null }|null} phaseData
 *   The phase as the dashboard keeps it.
 * @param {Array<Object>} activityResponses The activity's responses by phase.
 * @returns {{ responses: number, participants: number, messages: number }}
 */
export function restartImpact(phaseData, activityResponses) {
    const phaseId = positiveId(phaseData?.descriptor?.id);
    const responses = phaseId === null ? [] : phaseResponses(activityResponses, phaseId);
    const participants = new Set(responses
        .map(response => positiveId(response?.userId))
        .filter(userId => userId !== null));
    const messages = (Array.isArray(phaseData?.chatMessageCount) ? phaseData.chatMessageCount : [])
        .reduce((total, count) => total + (Number(count?.messageCount) || 0), 0);
    const iterations = responses.reduce((total, response) => total + iterationCount(response), 0);
    return { responses: iterations, participants: participants.size, messages };
}

/**
 * The `expectedStartedAt` of a restart of phase `phaseId`: the kept clock's
 * `startedAt` while the clock describes that phase, or null when it does not
 * (the clock must be read again first).
 *
 * @param {{ phaseId?: number, startedAt?: string|null, finished?: boolean }|null} clock
 * @param {number} phaseId
 * @returns {string|null}
 */
export function restartExpectedStartedAt(clock, phaseId) {
    if (!clock || clock.finished === true || positiveId(clock.phaseId) !== positiveId(phaseId)) {
        return null;
    }
    return typeof clock.startedAt === "string" && !Number.isNaN(Date.parse(clock.startedAt))
        ? clock.startedAt
        : null;
}

/**
 * Whether phase `phaseId` restarted since the teacher saw it start at
 * `expectedStartedAt`: the kept clock, which the dashboard updates from the
 * phase events, describes that phase with another start. False when nothing
 * was seen or the clock describes another phase.
 *
 * The structural correction route takes no `expectedStartedAt` (it compares
 * the items under the session lock), so a structural dialog checks this
 * before it sends a correction that restarts the phase.
 *
 * @param {string|null} expectedStartedAt
 * @param {Object|null} clock
 * @param {number} phaseId
 * @returns {boolean}
 */
export function restartedSince(expectedStartedAt, clock, phaseId) {
    if (typeof expectedStartedAt !== "string") {
        return false;
    }
    const current = restartExpectedStartedAt(clock, phaseId);
    return current !== null && Date.parse(current) !== Date.parse(expectedStartedAt);
}

/** The longest reason the restart and structural correction routes store. */
export const RESTART_REASON_MAX_LENGTH = 500;

/**
 * A reason as the routes take it: trimmed, null when empty, cut to
 * RESTART_REASON_MAX_LENGTH characters.
 * @param {unknown} reason
 * @returns {string|null}
 */
export function restartReason(reason) {
    if (typeof reason !== "string") {
        return null;
    }
    const trimmed = reason.trim();
    return trimmed === "" ? null : trimmed.slice(0, RESTART_REASON_MAX_LENGTH);
}
