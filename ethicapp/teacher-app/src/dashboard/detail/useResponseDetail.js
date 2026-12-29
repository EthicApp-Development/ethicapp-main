// The response detail panel's state on the dashboard page (#1531, epic
// #1502), as DashboardController kept `detail`: which row the panel shows,
// and when it closes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isRestart } from '@ethicapp/teacher-helpers/phase-transition-sync.js';
import { usePhaseData } from '../state/hooks.js';
import { detailSelection, detailTarget, detailTargetKey, targetRow } from './detailData.js';

// Characters a row key may hold, so it can sit in an attribute selector.
const ROW_KEY_PATTERN = /^[a-z]+:[A-Za-z0-9_-]+$/u;

function focusTableRow(key) {
  if (typeof document === 'undefined' || !ROW_KEY_PATTERN.test(String(key))) {
    return;
  }
  document.querySelector(`tr[data-detail-key="${key}"]`)?.focus();
}

/**
 * The panel's target on the page, for the phase the table shows.
 *
 * - `open(row, options)`: opens the panel on a row of the table, the
 *   `onOpenRow` argument `{ kind, id }`; another row replaces it.
 *   `options.initialTab` 'chat' opens a group on its chat when the panel has
 *   tabs.
 * - `close({ restoreFocus })`: closes it; with `restoreFocus`, the focus
 *   goes back to the row it showed (Escape and ×).
 * - `closeOnPhaseTransition(notice)`: for the PHASE_TRANSITION notices.
 *   Starting the next phase closes the panel, as does a restart of its
 *   phase, whose chat rooms close (decision of 2026-10-30).
 * - `target`: what the panel shows, or null while it is closed; it is also
 *   null once its row leaves the phase's table.
 * - `selection`: for the table, which marks the rows the panel shows.
 *
 * Selecting another phase closes the panel.
 * @param {object} store - The activity store.
 * @param {number|null} phaseId - The selected phase (useSelectedPhase).
 */
export function useResponseDetail(store, phaseId) {
  const [target, setTarget] = useState(null);
  const pendingFocus = useRef(null);
  const phase = usePhaseData(store, target?.phaseId ?? null);

  // Another phase in the table closes the panel, as DashboardController
  // selectPhaseById did; set while rendering, so nothing shows in between.
  if (target && target.phaseId !== phaseId) {
    setTarget(null);
  }

  const open = useCallback((row, options) => {
    const next = detailTarget(row, phaseId, { initialTab: row?.initialTab, ...options });
    if (next) {
      pendingFocus.current = null;
      setTarget(next);
    }
  }, [phaseId]);

  const close = useCallback(({ restoreFocus = false } = {}) => {
    pendingFocus.current = restoreFocus ? detailTargetKey(target) : null;
    setTarget(null);
  }, [target]);

  const closeOnPhaseTransition = useCallback((notice) => {
    setTarget((current) => {
      if (!current || (isRestart(notice) && Number(notice?.phaseId) !== current.phaseId)) {
        return current;
      }
      return null;
    });
  }, []);

  useEffect(() => {
    if (!target && pendingFocus.current) {
      const key = pendingFocus.current;
      pendingFocus.current = null;
      focusTableRow(key);
    }
  }, [target]);

  const shown = target && phase && targetRow(phase.state, target) ? target : null;
  const selection = useMemo(() => detailSelection(shown), [shown]);

  return {
    target: shown,
    selection,
    open,
    close,
    closeOnPhaseTransition
  };
}
