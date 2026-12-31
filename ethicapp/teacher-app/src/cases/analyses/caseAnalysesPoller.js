// The analyses chosen for one case, as the case view's tabs follow them
// (#1605, epic #1504): a port of the list handling of the AngularJS
// `case-view-tabs` component (#651, #1039, #1040), with no React in it.
//
// - The list (GET /cases/:id/analyses, statuses without documents) is read
//   when the poller starts and again every CASE_ANALYSES_POLL_INTERVAL_MS
//   (helpers/case-analyses.js, 5 s) while a generation is in flight.
// - One list request runs at a time: a refresh asked while one runs sends one
//   more request after it, and the next poll is scheduled only once a
//   request settled, so polls never overlap.
// - A local change (analyses added, an accepted generation, an edit, an
//   analysis removed) wins over a list response requested before it: that
//   response is dropped and the list is read again.
import {
  CASE_ANALYSES_POLL_INTERVAL_MS,
  isCaseAnalysisInFlight,
  mergeCaseAnalysis
} from '@ethicapp/teacher-helpers/case-analyses.js';
import { CASE_ANALYSIS_GENERATE_OUTCOMES } from '../api/caseAnalysesApi.js';

/** What the tabs know before the first list answers. */
export const NO_CASE_ANALYSES = Object.freeze({
  // The analyses, in the server's order.
  analyses: Object.freeze([]),
  // Whether the list has answered once.
  loaded: false,
  // Whether the last list request failed; the analyses shown stay.
  failed: false
});

/**
 * @param {object} options
 * @param {number} options.caseId
 * @param {{ list: Function, generate: Function }} options.caseAnalysesApi -
 *     The case analyses API (`cases/api/caseAnalysesApi.js`).
 * @param {number} [options.pollIntervalMs]
 * @param {{ error: Function }} [options.logger]
 */
export function createCaseAnalysesPoller({
  caseId,
  caseAnalysesApi,
  pollIntervalMs = CASE_ANALYSES_POLL_INTERVAL_MS,
  logger = console
}) {
  const listeners = new Set();
  let state = NO_CASE_ANALYSES;
  let running = false;
  // The next poll, scheduled only after the previous list request settles.
  let poll = null;
  // The list request in flight; at most one runs at a time.
  let refreshing = null;
  let refreshAgain = false;
  // Bumped by every local change, so a list response requested before it
  // cannot undo it.
  let localRevision = 0;

  function publish(changes) {
    state = Object.freeze({ ...state, ...changes });
    for (const listener of listeners) {
      listener();
    }
  }

  function cancelPoll() {
    if (poll !== null) {
      clearTimeout(poll);
      poll = null;
    }
  }

  function schedulePoll() {
    cancelPoll();
    if (!running || refreshing || !state.analyses.some(isCaseAnalysisInFlight)) {
      return;
    }
    poll = setTimeout(() => {
      poll = null;
      refresh();
    }, pollIntervalMs);
  }

  // One list request. Its answer is dropped once the poller stopped, or when
  // the list changed here meanwhile (then the list is read again).
  async function loadOnce() {
    const revision = localRevision;
    try {
      const analyses = await caseAnalysesApi.list(caseId);
      if (!running) {
        return;
      }
      if (revision !== localRevision) {
        refreshAgain = true;
        return;
      }
      publish({ analyses: Array.isArray(analyses) ? analyses : [], loaded: true, failed: false });
    } catch (error) {
      if (!running) {
        return;
      }
      logger.error('[CaseAnalysisTabs] Could not load the case analyses.', error);
      publish({ failed: true });
    }
  }

  /**
   * Reads the list again. A call while a request runs sends one more request
   * after it instead of a concurrent one. Resolves once the list settled.
   * @returns {Promise<void>}
   */
  function refresh() {
    if (!running) {
      return Promise.resolve();
    }
    if (refreshing) {
      refreshAgain = true;
      return refreshing;
    }
    cancelPoll();
    refreshing = (async () => {
      try {
        do {
          refreshAgain = false;
          await loadOnce();
        } while (refreshAgain && running);
      } finally {
        refreshing = null;
      }
      schedulePoll();
    })();
    return refreshing;
  }

  function changeLocally(analyses) {
    localRevision += 1;
    publish({ analyses });
    schedulePoll();
  }

  // One analysis as an endpoint of its own answered it (an accepted
  // generation, a stored edit), merged with the list's `ui` and `usable`.
  function update(analysis) {
    changeLocally(mergeCaseAnalysis(state.analyses, analysis));
  }

  return {
    /** The current `{ analyses, loaded, failed }`; the same object until it changes. */
    getState() {
      return state;
    },

    /** Calls `listener()` after each change; returns the unsubscribe function. */
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** Starts following the case: reads the list, and polls as needed. */
    start() {
      running = true;
      return refresh();
    },

    /** Stops: no more requests, and answers still in flight are dropped. */
    stop() {
      running = false;
      cancelPoll();
    },

    refresh,

    /**
     * The list the "Add analysis" request answered (POST /cases/:id/analyses),
     * with the new analyses in their processing state.
     * @param {object[]} analyses
     */
    replace(analyses) {
      changeLocally(Array.isArray(analyses) ? analyses : []);
    },

    /**
     * One analysis as an endpoint of its own answered it (an accepted
     * generation, a stored edit), merged with the list's `ui` and `usable`.
     * @param {object} analysis
     */
    update,

    /** Leaves out an analysis that was removed. */
    remove(serviceId) {
      changeLocally(state.analyses.filter((analysis) => analysis.serviceId !== serviceId));
    },

    /**
     * Requests a new generation and applies its result here, so it is kept
     * and followed even when the panel that asked for it was closed
     * meanwhile. Resolves the outcome ("accepted", "busy" or "disabled") for
     * the panel's notice; rejects when the request fails.
     * @param {string} serviceId
     * @returns {Promise<string>}
     */
    async generate(serviceId) {
      const { outcome, analysis } = await caseAnalysesApi.generate(caseId, serviceId);
      if (!running) {
        return outcome;
      }
      if (outcome === CASE_ANALYSIS_GENERATE_OUTCOMES.ACCEPTED) {
        update(analysis);
      } else {
        // A generation in flight or a disabled service: show the current state.
        refresh();
      }
      return outcome;
    }
  };
}
