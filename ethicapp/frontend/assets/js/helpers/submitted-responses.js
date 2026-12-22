// The activity dashboard's copy of an activity's responses (#1378, epic
// #1364): GET /activities/:session_id/responses gives them as `phases`, each
// `{ phaseId, phaseNumber, responses }`, the latest iteration per item
// instance and participant. The teacher's `onResponseSubmitted` notice
// brings each new submission:
//
//     { itemInstanceId, itemKey, userId, groupId, body, iteration,
//       submittedAt, phaseId }
//
// and is merged here, so the tables update without reading every response
// again. Plain ES module with no AngularJS.

// The fields of a response the dashboard keeps.
const RESPONSE_FIELDS = Object.freeze([
    "itemInstanceId", "itemKey", "userId", "groupId", "body", "iteration", "submittedAt",
]);

function positiveId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function iterationOf(response) {
    const iteration = Number(response?.iteration);
    return Number.isFinite(iteration) ? iteration : null;
}

/**
 * A notice's response as the dashboard keeps it, or null when it does not
 * name its phase, item instance and participant.
 * @param {Object} notice
 * @returns {Object|null}
 */
export function submittedResponse(notice) {
    if (positiveId(notice?.phaseId) === null || positiveId(notice?.itemInstanceId) === null
        || positiveId(notice?.userId) === null) {
        return null;
    }
    const response = {};
    RESPONSE_FIELDS.forEach(field => {
        response[field] = notice[field] ?? null;
    });
    response.itemInstanceId = Number(notice.itemInstanceId);
    response.userId = Number(notice.userId);
    return response;
}

/**
 * Merges a submitted response into the activity's responses, in place: it
 * replaces the participant's response to the same item instance unless that
 * one is a later iteration, or joins the phase's responses. A phase the
 * responses do not hold yet is added with `phaseNumber`.
 *
 * @param {Array<Object>} phases The activity's responses, by phase.
 * @param {Object} notice The `onResponseSubmitted` payload.
 * @param {{ phaseNumber?: number|null }} [options]
 * @returns {boolean} Whether the response was kept.
 */
export function mergeSubmittedResponse(phases, notice, { phaseNumber = null } = {}) {
    const response = submittedResponse(notice);
    if (!response || !Array.isArray(phases)) {
        return false;
    }
    const phaseId = Number(notice.phaseId);
    let phase = phases.find(candidate => Number(candidate?.phaseId) === phaseId);
    if (!phase) {
        phase = { phaseId, phaseNumber, responses: [] };
        phases.push(phase);
    }
    if (!Array.isArray(phase.responses)) {
        phase.responses = [];
    }

    const existing = phase.responses.find(candidate =>
        Number(candidate?.itemInstanceId) === response.itemInstanceId
        && Number(candidate?.userId) === response.userId);
    if (!existing) {
        phase.responses.push(response);
        return true;
    }
    const known = iterationOf(existing);
    const incoming = iterationOf(response);
    if (known !== null && incoming !== null && incoming < known) {
        return false;
    }
    Object.assign(existing, response);
    return true;
}

/**
 * A phase's responses, by phase id.
 * @param {Array<Object>} phases
 * @param {number|string} phaseId
 * @returns {Array<Object>}
 */
export function phaseResponses(phases, phaseId) {
    const phase = (Array.isArray(phases) ? phases : [])
        .find(candidate => Number(candidate?.phaseId) === Number(phaseId));
    return Array.isArray(phase?.responses) ? phase.responses : [];
}
