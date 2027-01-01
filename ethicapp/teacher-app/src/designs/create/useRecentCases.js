import { useCallback, useRef, useState } from 'react';
import { useLatest } from '../../dashboard/bar/useLatest.js';
import { recentCases } from './caseChoice.js';

/**
 * "Tus casos recientes" (#1644, frame C): the teacher's own cases changed
 * last, loaded the first time the case search asks for them (`request()`,
 * when its field is focused and empty) and kept for the page's life.
 *
 * @param {(() => Promise<object[]>)|null} load - casesApi.own, or null for
 *     no recent cases.
 * @returns {{ cases: object[], loading: boolean, request: () => void }}
 */
export function useRecentCases(load) {
  const [state, setState] = useState({ cases: [], loading: false });
  const requested = useRef(false);
  const loadRef = useLatest(load);

  const request = useCallback(() => {
    if (requested.current || !loadRef.current) {
      return;
    }
    requested.current = true;
    setState({ cases: [], loading: true });
    Promise.resolve()
      .then(() => loadRef.current())
      .then((cases) => setState({ cases: recentCases(cases), loading: false }))
      .catch((error) => {
        console.error('[useRecentCases] Could not load the recent cases.', error);
        setState({ cases: [], loading: false });
      });
  }, [loadRef]);

  return { ...state, request };
}
