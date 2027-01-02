// The routes the dashboard's corrections and phase restart call (#1534, epic
// #1502), over the teacher app's API client (src/api/apiClient.js): the
// routes of backend/controllers/activities/corrections.js, correction-history.js and
// phase-start.js, whose JSDoc documents each body and answer. Only the
// activity's teacher may call them.
//
// Every method resolves `{ ok: true, status, code: null, data }` with the
// server's answer, or `{ ok: false, status, code, data }` for a refusal (status
// 0 when the request did not reach the server), so the shared helpers of
// correctionOutcomes.js read both. None throws.
import { requestFailure } from './correctionOutcomes.js';
import { teacherApi } from '../../api/teacherApi.js';

function phaseReference(phaseRef) {
  return encodeURIComponent(String(phaseRef));
}

// An ApiError in the `{ status, data }` shape requestFailure reads.
function failureOf(error) {
  return requestFailure({ status: error?.status, data: error?.body });
}

/**
 * @param {{ get: Function, post: Function, put: Function, patch: Function }} api
 *     An API client (createApiClient), such as the page's `teacherApi`.
 */
export function createCorrectionsApi(api) {
  async function send(call) {
    try {
      const data = await call();
      return { ok: true, status: 200, code: null, data: data ?? null };
    } catch (error) {
      return failureOf(error);
    }
  }

  return {
    /**
     * A text correction of a started phase's item instance: a new revision
     * with its reason (PATCH /activities/:sid/items/:id).
     * @param {number} sessionId
     * @param {number} itemInstanceId
     * @param {{ definition: object, reason?: string|null, applyToDesign?: boolean }} body
     */
    correctItemInstance(sessionId, itemInstanceId, { definition, reason = null, applyToDesign = false }) {
      return send(() => api.patch(
        `/activities/${sessionId}/items/${encodeURIComponent(itemInstanceId)}`,
        { definition, reason, applyToDesign: applyToDesign === true }
      ));
    },

    /**
     * A text correction of an item of a phase not started yet, in the
     * snapshot only (PATCH /activities/:sid/phases/:phase/items/:key). The
     * server stores no reason for it, so none is sent.
     * @param {number} sessionId
     * @param {string} phaseRef - The snapshot phase's key.
     * @param {string} itemKey
     * @param {{ definition: object, applyToDesign?: boolean }} body
     */
    correctSnapshotItem(sessionId, phaseRef, itemKey, { definition, applyToDesign = false }) {
      return send(() => api.patch(
        `/activities/${sessionId}/phases/${phaseReference(phaseRef)}/items/${encodeURIComponent(itemKey)}`,
        { definition, applyToDesign: applyToDesign === true }
      ));
    },

    /**
     * A structural correction: the phase's whole item list
     * (PUT /activities/:sid/phases/:phase/items). `restart` is true only once
     * the teacher confirmed the restart of the phase in progress; with it,
     * `expectedStartedAt` is the phase's start the teacher saw, so a phase
     * restarted meanwhile is refused with 409 PHASE_RESTARTED.
     * @param {number} sessionId
     * @param {string} phaseRef - The snapshot phase's key.
     * @param {{ items: Array<object>, restart?: boolean, reason?: string|null,
     *     applyToDesign?: boolean, expectedStartedAt?: string|null }} body
     */
    correctPhaseItems(sessionId, phaseRef, {
      items, restart = false, reason = null, applyToDesign = false, expectedStartedAt = null
    }) {
      const body = { items, restart: restart === true, reason, applyToDesign: applyToDesign === true };
      if (restart === true && typeof expectedStartedAt === 'string') {
        body.expectedStartedAt = expectedStartedAt;
      }
      return send(() => api.put(`/activities/${sessionId}/phases/${phaseReference(phaseRef)}/items`, body));
    },

    /**
     * A correction of a phase's instructions
     * (PATCH /activities/:sid/phases/:phase/instructions). The content type
     * is not sent, so the server keeps the phase's. `hasInstructions` turns
     * the phase's instructions on or off (#1491); without a boolean it is not
     * sent, and the server keeps the phase's choice.
     * @param {number} sessionId
     * @param {string} phaseRef - The snapshot phase's key.
     * @param {{ instructions: string, hasInstructions?: boolean, applyToDesign?: boolean }} body
     */
    correctPhaseInstructions(sessionId, phaseRef, { instructions, hasInstructions, applyToDesign = false }) {
      const body = { instructions, applyToDesign: applyToDesign === true };
      if (typeof hasInstructions === 'boolean') {
        body.hasInstructions = hasInstructions;
      }
      return send(() => api.patch(
        `/activities/${sessionId}/phases/${phaseReference(phaseRef)}/instructions`,
        body
      ));
    },

    /**
     * The changes made to the activity: `{ items, restarts }`
     * (GET /activities/:sid/corrections).
     * @param {number} sessionId
     */
    readHistory(sessionId) {
      return send(() => api.get(`/activities/${sessionId}/corrections`));
    },

    /**
     * Restarts the phase in progress
     * (POST /activities/:sid/phases/:phase_id/restart) with the teacher's
     * note and the phase start the teacher saw. See restartPhase in
     * phaseRestart.js, which checks that start first and reads the activity
     * again after.
     * @param {number} sessionId
     * @param {number} phaseId
     * @param {{ reason: string|null, expectedStartedAt: string }} body
     */
    restartPhase(sessionId, phaseId, { reason, expectedStartedAt }) {
      return send(() => api.post(
        `/activities/${sessionId}/phases/${encodeURIComponent(phaseId)}/restart`,
        { reason, expectedStartedAt }
      ));
    },

    /**
     * What a restart of a phase would move to the superseded run, as the
     * server reports it now: the activity's latest responses
     * (GET /activities/:sid/responses) and the phase's chat message counts
     * (GET /phases/:id/message_count). Resolves the outcome of the two
     * reads, with `data: { responses, chatMessageCount }`.
     * @param {number} sessionId
     * @param {number} phaseId
     */
    readRestartInputs(sessionId, phaseId) {
      return send(async () => {
        const [responses, counts] = await Promise.all([
          api.get(`/activities/${sessionId}/responses`),
          api.get(`/phases/${encodeURIComponent(phaseId)}/message_count`)
        ]);
        return {
          responses: Array.isArray(responses?.phases) ? responses.phases : [],
          chatMessageCount: Array.isArray(counts?.messageCount) ? counts.messageCount : []
        };
      });
    }
  };
}

/** The page's corrections API, over teacherApi. */
export const correctionsApi = createCorrectionsApi(teacherApi);
