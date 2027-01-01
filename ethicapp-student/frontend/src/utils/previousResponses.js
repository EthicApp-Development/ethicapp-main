/**
 * The group's previous responses a phase shows beside its items (GET
 * /phases/:id/user_group/:userId/previous_responses): which earlier phases
 * the design names, the request, and what the phase shows of the answer,
 * derived while rendering so that no effect resets state between requests
 * (components/session-detail/phases/PhaseView.jsx).
 */

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

/**
 * The earlier phase numbers the phase's design names
 * (`features.previousResponses`), without repeats, in order.
 * @param {object|null} phase
 * @returns {number[]}
 */
export function previousPhaseNumbersOf(phase) {
  const configured = Array.isArray(phase?.features?.previousResponses) ? phase.features.previousResponses : [];

  return Array.from(new Set(
    configured
      .map((phaseNumber) => Number(phaseNumber))
      .filter((phaseNumber) => Number.isInteger(phaseNumber) && phaseNumber > 0)
  )).sort((left, right) => left - right);
}

/**
 * The request's identity, or null when the phase asks for none (no earlier
 * phase named, or no phase or participant id). A correction of the activity
 * (`contentRevision`, epic #1414) asks again, since it may change an earlier
 * phase's item text shown here.
 * @param {{ phaseId: unknown, userId: unknown, phaseNumbersKey: string, contentRevision?: number }} request
 * @returns {string|null}
 */
export function previousResponsesRequestKey({ phaseId, userId, phaseNumbersKey, contentRevision = 0 }) {
  const normalizedPhaseId = positiveInteger(phaseId);
  const normalizedUserId = positiveInteger(userId);

  if (!phaseNumbersKey || normalizedPhaseId === null || normalizedUserId === null) {
    return null;
  }

  return `${normalizedPhaseId}:${normalizedUserId}:${phaseNumbersKey}:${contentRevision}`;
}

const NONE = Object.freeze({ loading: false, failed: false, data: null });
const LOADING = Object.freeze({ loading: true, failed: false, data: null });

/**
 * What the phase shows: nothing without a request, loading until the answer
 * to the current request arrives, then its data or its failure.
 * @param {{ key: string, failed: boolean, data: object|null }|null} answer -
 *     The last answer, tagged with the key of its request.
 * @param {string|null} requestKey - previousResponsesRequestKey() now.
 * @returns {{ loading: boolean, failed: boolean, data: object|null }}
 */
export function previousResponsesView(answer, requestKey) {
  if (requestKey === null) {
    return NONE;
  }

  if (answer?.key !== requestKey) {
    return LOADING;
  }

  return { loading: false, failed: answer.failed === true, data: answer.failed ? null : answer.data ?? null };
}
