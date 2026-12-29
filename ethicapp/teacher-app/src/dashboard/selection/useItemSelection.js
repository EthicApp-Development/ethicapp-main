// The selection from the item panels to the table (#1533, epic #1502),
// "Selection and the table" in docs/design/teacher-activity-dashboard/:
// the participants behind a bar, an option or a group of a panel, which the
// toolbar's chip names and the table highlights.
import { useCallback, useMemo, useState } from 'react';
import { isRestart } from '@ethicapp/teacher-helpers/phase-transition-sync.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import { ACTIVITY_NOTICES } from '../state/activityStore.js';
import { useActivityNotice } from '../state/hooks.js';
import { normalizeIdentity, resolveSelection, sameIdentity } from './selectionIdentity.js';

/**
 * The selection of the phase `phaseId`, one at a time:
 *
 * - `selection`: `{ itemKey, itemInstanceId, viewKey, markKey, label,
 *   participantIds }`, or null. Only the identity of the mark is kept; the
 *   label and the participants come from `results` on each render, so they
 *   follow new responses and the page's language;
 * - `select(identity)`: what the item panels' `onSelect` calls with
 *   `{ itemKey, itemInstanceId, viewKey, markKey }`. Another mark replaces
 *   the selection; the selected mark again clears it;
 * - `clear()`: the chip's ✕;
 * - `onlySelected` and `setOnlySelected(boolean)`: "Mostrar solo estos",
 *   which hides the table's other rows. Each new selection starts with it
 *   off, and it is off while the selection has nobody.
 *
 * The selection belongs to its phase: selecting another phase clears it, as
 * do starting the next phase (the PHASE_TRANSITION notice) and a restart of
 * its own phase, whose responses start over. A restart of another phase
 * keeps it. After an item correction (ITEMS_CORRECTED) it stays while its
 * mark still exists. It lives above the Por ítem / Por participante switch,
 * so it survives the switch.
 * @param {object} store - The activity store.
 * @param {number|null} phaseId - The phase the Respuestas tab shows.
 * @param {Array<object>} results - That phase's item results
 *     (itemViews/itemResults.js selectPhaseItemResults).
 */
export function useItemSelection(store, phaseId, results) {
  const { t } = useTranslation();
  // `{ phaseId, identity, onlySelected, corrected }`, or null; `corrected`
  // asks the next render whether the mark survived an item correction.
  const [current, setCurrent] = useState(null);
  const own = current && current.phaseId === phaseId ? current : null;
  const selection = useMemo(() => (own ? resolveSelection(own.identity, results, t) : null), [own, results, t]);

  // Set while rendering, so nothing stale shows in between: another phase
  // clears the selection, and so does a correction that removed its mark.
  if (current && !own) {
    setCurrent(null);
  } else if (own?.corrected) {
    setCurrent(selection ? { ...own, corrected: false } : null);
  }

  const select = useCallback((next) => {
    const identity = normalizeIdentity(next);
    if (!identity) {
      return;
    }
    setCurrent((previous) => (
      previous && previous.phaseId === phaseId && sameIdentity(previous.identity, identity)
        ? null
        : { phaseId, identity, onlySelected: false, corrected: false }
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

  // The store notifies once the corrected activity is read, so the next
  // render resolves the mark against the corrected items.
  useActivityNotice(store, ACTIVITY_NOTICES.ITEMS_CORRECTED, () => {
    setCurrent((previous) => (previous ? { ...previous, corrected: true } : previous));
  });

  return {
    selection,
    onlySelected: Boolean(own?.onlySelected) && Boolean(selection) && selection.participantIds.length > 0,
    select,
    clear,
    setOnlySelected
  };
}
