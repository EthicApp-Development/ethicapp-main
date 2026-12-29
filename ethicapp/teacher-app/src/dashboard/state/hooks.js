// React hooks over an activity store (activityStore.js, #1526, epic #1502).
// The dashboard page opens one store with useActivityStore and hands it to
// its parts, which read it with the hooks below and the selectors of
// selectors.js.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { resolveSelectedPhaseId, selectedPhaseData } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { isRestart } from '@ethicapp/teacher-helpers/phase-transition-sync.js';
import { teacherApi } from '../../api/teacherApi.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useTeacherRealtime } from '../../realtime/hooks.js';
import { createActivityApi } from './activityApi.js';
import { ACTIVITY_NOTICES, createActivityStore } from './activityStore.js';
import {
  selectCurrentPhaseId,
  selectPhaseData,
  selectPseudonymNumbers,
  selectStartedPhases
} from './selectors.js';

function useLatest(value) {
  const ref = useRef(value);

  useEffect(() => {
    ref.current = value;
  }, [value]);

  return ref;
}

/**
 * The store of the activity of `sessionId`, loaded and following the
 * session room while the component is mounted. A new id opens a new store.
 * @param {number|string} sessionId
 * @param {{ api?: object }} [options] - An API client (createApiClient), for
 *     tests; the page's teacherApi otherwise. The realtime client is the
 *     provided one (TeacherRealtimeContext) or the page's.
 */
export function useActivityStore(sessionId, { api = teacherApi } = {}) {
  const realtime = useTeacherRealtime();
  const store = useMemo(
    () => createActivityStore({ sessionId, api: createActivityApi(api), realtime }),
    [sessionId, api, realtime]
  );

  useEffect(() => store.start(), [store]);

  return store;
}

/** The store's state snapshot, re-rendering on each change. */
export function useActivitySnapshot(store) {
  return useSyncExternalStore(store.subscribe, store.getState);
}

/**
 * Calls `handler(notice)` with each notice of `type` (ACTIVITY_NOTICES)
 * while the component is mounted; every notice without a type.
 */
export function useActivityNotice(store, type, handler) {
  const handlerRef = useLatest(handler);

  useEffect(() => store.onNotice((notice) => {
    if (!type || notice.type === type) {
      handlerRef.current?.(notice);
    }
  }), [store, type, handlerRef]);
}

/** Every started phase's data (selectStartedPhases), in the page's language. */
export function useStartedPhases(store) {
  const state = useActivitySnapshot(store);
  const { t } = useTranslation();
  return selectStartedPhases(state, t);
}

/** A started phase's data (selectPhaseData), or null. */
export function usePhaseData(store, phaseId) {
  const state = useActivitySnapshot(store);
  const { t } = useTranslation();
  return selectPhaseData(state, phaseId, t);
}

/**
 * The students' pseudonym numbers, a Map from student id to number. While
 * `enabled` (names hidden), they are read, and read again after each
 * participant joins.
 */
export function usePseudonymNumbers(store, enabled) {
  const state = useActivitySnapshot(store);

  useEffect(() => (enabled ? store.followPseudonyms() : undefined), [store, enabled]);

  return selectPseudonymNumbers(state);
}

/**
 * The phase the navigator and the table show, as DashboardController
 * selects it: the phase the teacher chose while it is started, else the
 * current phase, else the last one started. Each phase transition moves to
 * the new phase, whoever started it; a restart keeps the selection.
 * @returns {{ selectedPhaseId: number|null, selectedPhase: object|null,
 *     selectPhase: (phaseId: number) => void }}
 */
export function useSelectedPhase(store) {
  const state = useActivitySnapshot(store);
  const startedPhases = useStartedPhases(store);
  const [chosenPhaseId, setChosenPhaseId] = useState(null);

  useActivityNotice(store, ACTIVITY_NOTICES.PHASE_TRANSITION, (notice) => {
    if (!isRestart(notice)) {
      setChosenPhaseId(notice.phaseId);
    }
  });

  const startedPhasesRef = useLatest(startedPhases);
  const selectedPhaseId = resolveSelectedPhaseId(chosenPhaseId, startedPhases, selectCurrentPhaseId(state));
  // As DashboardController selectPhaseById: only a started phase.
  const selectPhase = useCallback((phaseId) => {
    if (selectedPhaseData(startedPhasesRef.current, phaseId)) {
      setChosenPhaseId(phaseId);
    }
  }, [startedPhasesRef]);

  return {
    selectedPhaseId,
    selectedPhase: selectedPhaseData(startedPhases, selectedPhaseId),
    selectPhase
  };
}
