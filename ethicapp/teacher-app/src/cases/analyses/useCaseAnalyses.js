import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createCaseAnalysesPoller, NO_CASE_ANALYSES } from './caseAnalysesPoller.js';

const noSubscription = () => () => {};
const noAnalyses = () => NO_CASE_ANALYSES;

/**
 * The analyses chosen for case `caseId`, followed by a poller
 * (caseAnalysesPoller.js) while the component is mounted: read on mount,
 * polled while a generation is in flight, and dropped for another case.
 * Without a case id nothing is read.
 * @param {number|null} caseId
 * @param {{ caseAnalysesApi: object, pollIntervalMs?: number, logger?: object }} options
 * @returns {{ analyses: object[], loaded: boolean, failed: boolean, poller: object|null }}
 *     `poller` carries `refresh`, `replace`, `update`, `remove` and `generate`.
 */
export function useCaseAnalyses(caseId, { caseAnalysesApi, pollIntervalMs, logger }) {
  const poller = useMemo(
    () => (caseId ? createCaseAnalysesPoller({ caseId, caseAnalysesApi, pollIntervalMs, logger }) : null),
    [caseId, caseAnalysesApi, pollIntervalMs, logger]
  );

  useEffect(() => {
    if (!poller) {
      return undefined;
    }
    poller.start();
    return () => poller.stop();
  }, [poller]);

  const state = useSyncExternalStore(poller?.subscribe ?? noSubscription, poller?.getState ?? noAnalyses);
  return { ...state, poller };
}
