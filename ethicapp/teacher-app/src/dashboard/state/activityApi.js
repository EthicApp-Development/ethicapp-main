// The endpoints the activity dashboard reads and acts with (#1526, epic
// #1502), over the teacher app's API client (src/api/apiClient.js). Each
// call answers what the AngularJS ActivityStateService keeps of the same
// endpoint (ethicapp/frontend/assets/js/services/activity-state.service.js),
// or rejects: with the client's ApiError when the server refused, or with an
// Error when the answer has another shape. What a failure means is the
// store's to decide (activityStore.js).

function invalidAnswer(path) {
  return new Error(`Unexpected answer from ${path}.`);
}

function isNotFound(error) {
  return error?.status === 404;
}

/**
 * @param {{ get: Function, post: Function }} api - An API client
 *     (createApiClient), such as the page's `teacherApi`.
 */
export function createActivityApi(api) {
  async function readList(path, field, { emptyWhenMissing = false } = {}) {
    let body;

    try {
      body = await api.get(path);
    } catch (error) {
      // An activity without phases or responses yet may answer 404.
      if (emptyWhenMissing && isNotFound(error)) {
        return [];
      }
      throw error;
    }

    if (Array.isArray(body?.[field])) {
      return body[field];
    }
    if (emptyWhenMissing) {
      return [];
    }
    throw invalidAnswer(path);
  }

  return {
    /** The session's users: `[{ id, name, role, mail, device, ... }]`. */
    sessionUsers: (sessionId) => readList(`/sessions/${sessionId}/users`, 'users'),

    /**
     * The activity descriptor: `{ status, designId, design, currentPhase,
     * phases: [{ id, number, mode, phaseKey, items, chatRooms }], ... }`.
     */
    async descriptor(sessionId) {
      const path = `/activities/${sessionId}/descriptor`;
      const body = await api.get(path);

      if (!body?.descriptor || typeof body.descriptor !== 'object') {
        throw invalidAnswer(path);
      }
      return body.descriptor;
    },

    /** The phases started so far: `[{ id, number, chat, ... }]`. */
    startedPhases: (sessionId) => readList(`/activities/${sessionId}/phases`, 'phases', { emptyWhenMissing: true }),

    /**
     * The latest responses, by phase: `[{ phaseId, phaseNumber, responses:
     * [{ itemInstanceId, itemKey, userId, groupId, body, iteration,
     * submittedAt }] }]`.
     */
    responses: (sessionId) => readList(`/activities/${sessionId}/responses`, 'phases', { emptyWhenMissing: true }),

    /** A team phase's groups: `[{ id, number, participants, members }]`. */
    groups: (phaseId) => readList(`/phases/${phaseId}/groups`, 'groups'),

    /**
     * The messages per chat room and author of a phase: `[{ chatRoomId,
     * phaseId, groupId, userId, messageCount }]`, an AI agent's under
     * `userId` null.
     */
    chatMessageCount: (phaseId) => readList(`/phases/${phaseId}/message_count`, 'messageCount'),

    /**
     * The students' pseudonym numbers (#897): `[{ userId, number }]`. Each
     * read numbers the students who joined since the last one.
     */
    pseudonyms: (sessionId) => readList(`/sessions/${sessionId}/pseudonyms`, 'pseudonyms'),

    /** The phase clock (backend/helpers/phase-clock.js). */
    clock: (sessionId) => api.get(`/activities/${sessionId}/clock`),

    /**
     * Starts the next phase (#906): `{ id, number }` of the new phase, or
     * null when the answer does not name it (the phase started all the
     * same). A refusal rejects with the ApiError, whose `code` says why
     * (PHASE_CHANGED, NO_NEXT_PHASE, ACTIVITY_FINISHED, MISSING_CASE_INPUTS,
     * INVALID_PHASE_DESIGN, ...).
     */
    async startNextPhase(sessionId, expectedPhaseNumber) {
      const body = await api.post(`/activities/${sessionId}/phases/next`, { expectedPhaseNumber });
      return body?.phase && Number(body.phase.id) ? body.phase : null;
    },

    /** Finishes the activity (#1440); the server's answer. */
    finish: (sessionId) => api.post(`/activities/${sessionId}/finish`)
  };
}
