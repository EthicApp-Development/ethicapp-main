import { useEffect, useState } from 'react';
import { correctionsApi } from './correctionsApi.js';
import { readRestartImpact } from './phaseRestart.js';

/**
 * What a restart of phase `phaseId` would move to the superseded run, read
 * from the server when `phaseId` is set (readRestartImpact):
 * `{ impact, loading }`, `impact` being `{ responses, participants,
 * messages }`, or null while it is read and without a phase.
 * @param {object} store - The activity's store.
 * @param {number|null} phaseId
 * @param {{ api?: ReturnType<import('./correctionsApi.js').createCorrectionsApi> }} [options]
 */
export function useRestartImpact(store, phaseId, { api = correctionsApi } = {}) {
  const [read, setRead] = useState({ phaseId: null, impact: null });

  useEffect(() => {
    if (!phaseId) {
      return undefined;
    }
    let active = true;
    readRestartImpact({ api, store, phaseId }).then((impact) => {
      if (active) {
        setRead({ phaseId, impact });
      }
    });
    return () => {
      active = false;
    };
  }, [api, store, phaseId]);

  const impact = phaseId && read.phaseId === phaseId ? read.impact : null;
  return { impact, loading: Boolean(phaseId) && impact === null };
}
