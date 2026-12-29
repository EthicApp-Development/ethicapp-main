// "+1 min" of the phase timer (#1115, #1527): the endpoint and what its
// answer does to the activity store, as the AngularJS
// ActivityStateService.extendPhaseClock does.

/**
 * Adds one minute to the phase's deadline. `expectedEndsAt` is the kept
 * clock's deadline, so the server adds one minute once however many
 * dashboards ask. The clock of the answer goes to the store; a refusal
 * (409) keeps the clock it carries, or reads the clock again. Never throws.
 * @param {object} options
 * @param {{ post: Function }} options.api - The app's API client.
 * @param {{ acceptPhaseClock: Function, refreshClock: Function }} options.store
 * @param {number} options.sessionId
 * @param {number} options.phaseId
 * @param {string} options.expectedEndsAt
 * @returns {Promise<{ ok: boolean, code: string|null }>} `code` is the
 *     refusal's (DEADLINE_CHANGED, PHASE_NOT_CURRENT, ...), null otherwise.
 */
export async function extendPhaseClock({ api, store, sessionId, phaseId, expectedEndsAt }) {
  try {
    const clock = await api.post(`/activities/${sessionId}/phases/${phaseId}/clock/extend`, {
      minutes: 1,
      expectedEndsAt
    });
    store.acceptPhaseClock(clock);
    return { ok: true, code: null };
  } catch (error) {
    const code = typeof error?.code === 'string' ? error.code : null;
    if (error?.status === 409) {
      if (error.body?.clock) {
        store.acceptPhaseClock(error.body.clock);
      } else {
        await store.refreshClock();
      }
    } else {
      console.error(`Could not add a minute to the phase clock of activity ${sessionId}.`, error);
    }
    return { ok: false, code };
  }
}
