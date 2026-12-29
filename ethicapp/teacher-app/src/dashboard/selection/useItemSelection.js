// The selection from the item panels to the table (#1533, epic #1502),
// "Selection and the table" in docs/design/teacher-activity-dashboard/:
// the participants behind a bar, an option or a group of a panel, which the
// toolbar's chip names and the table highlights.
import { useCallback, useState } from 'react';
import { isRestart } from '@ethicapp/teacher-helpers/phase-transition-sync.js';
import { ACTIVITY_NOTICES } from '../state/activityStore.js';
import { useActivityNotice } from '../state/hooks.js';
import { normalizeSelection, sameSelection } from './selectionRows.js';

/**
 * The selection of the phase `phaseId`, one at a time:
 *
 * - `selection`: `{ itemKey, label, participantIds }`, or null;
 * - `select(selection)`: what the item views' `onSelect` calls. Another mark
 *   replaces the selection; the selected mark again clears it;
 * - `clear()`: the chip's ✕;
 * - `onlySelected` and `setOnlySelected(boolean)`: "Mostrar solo estos",
 *   which hides the table's other rows. Each new selection starts with it
 *   off, and it stays off for a selection of nobody.
 *
 * The selection belongs to its phase: selecting another phase clears it, as
 * do starting the next phase (the PHASE_TRANSITION notice) and a restart of
 * its own phase, whose responses start over. A restart of another phase
 * keeps it. It lives above the Por ítem / Por participante switch, so it
 * survives the switch.
 * @param {object} store - The activity store.
 * @param {number|null} phaseId - The phase the Respuestas tab shows.
 */
export function useItemSelection(store, phaseId) {
  // `{ phaseId, selection, onlySelected }`, or null.
  const [current, setCurrent] = useState(null);

  // Another phase clears the selection; set while rendering, so the other
  // phase never shows it.
  if (current && current.phaseId !== phaseId) {
    setCurrent(null);
  }

  const select = useCallback((next) => {
    const selection = normalizeSelection(next);
    if (!selection) {
      return;
    }
    setCurrent((previous) => (
      previous && previous.phaseId === phaseId && sameSelection(previous.selection, selection)
        ? null
        : { phaseId, selection, onlySelected: false }
    ));
  }, [phaseId]);

  const clear = useCallback(() => setCurrent(null), []);

  const setOnlySelected = useCallback((value) => {
    setCurrent((previous) => (previous ? { ...previous, onlySelected: Boolean(value) } : previous));
  }, []);

  useActivityNotice(store, ACTIVITY_NOTICES.PHASE_TRANSITION, (notice) => {
    setCurrent((previous) => {
      if (!previous || (isRestart(notice) && Number(notice?.phaseId) !== previous.phaseId)) {
        return previous;
      }
      return null;
    });
  });

  const shown = current && current.phaseId === phaseId ? current : null;
  return {
    selection: shown?.selection ?? null,
    onlySelected: Boolean(shown?.onlySelected) && shown.selection.participantIds.length > 0,
    select,
    clear,
    setOnlySelected
  };
}
