// The Diseño tab's change actions (#1534, epic #1502), as the AngularJS
// activity-design component opens its dialogs and DashboardController
// follows what they saved (afterCorrection).
import { useCallback, useMemo, useState } from 'react';
import { useActivitySnapshot } from '../state/hooks.js';
import { selectDescriptor, selectDesign } from '../state/selectors.js';
import { correctionToast, followedCorrection } from './correctionNotices.js';

/** The dialogs the Diseño tab opens, as `open.kind`. */
export const CORRECTION_DIALOGS = Object.freeze({
  ITEM: 'item',
  INSTRUCTIONS: 'instructions',
  QUESTIONS: 'questions'
});

/**
 * What the Diseño tab needs to change the activity while it runs:
 *
 * - `actions`, for DesignTab: `onEditItem(phase, item)`,
 *   `onEditInstructions(phase)` and `onEditQuestions(phase)`. Each opens
 *   its dialog only when the element carries the capability
 *   (activityDesignView()), one at a time.
 * - `open`: the dialog to show, `{ kind, phase, item, designId,
 *   designPhases }` with what it was opened on, or null.
 * - `close(result)`: closes it. A saved change (correctionResult()) is read
 *   again at once (store.followCorrection) and told in a toast, "no change"
 *   included.
 *
 * @param {object} store - The activity's store.
 * @param {(toast: object) => void} [onToast] - The dashboard's toasts.
 */
export function useDesignCorrections(store, onToast) {
  const state = useActivitySnapshot(store);
  const designId = selectDescriptor(state)?.designId ?? null;
  const designPhases = selectDesign(state)?.phases ?? null;
  const [open, setOpen] = useState(null);

  const openDialog = useCallback((kind, phase, item = null) => {
    setOpen((current) => current ?? {
      kind,
      phase,
      item,
      designId,
      designPhases: Array.isArray(designPhases) ? designPhases : []
    });
  }, [designId, designPhases]);

  const actions = useMemo(() => ({
    onEditItem(phase, item) {
      if (item?.capabilities?.text) {
        openDialog(CORRECTION_DIALOGS.ITEM, phase, item);
      }
    },
    onEditInstructions(phase) {
      if (phase?.capabilities?.instructions) {
        openDialog(CORRECTION_DIALOGS.INSTRUCTIONS, phase);
      }
    },
    onEditQuestions(phase) {
      if (phase?.capabilities?.questions) {
        openDialog(CORRECTION_DIALOGS.QUESTIONS, phase);
      }
    }
  }), [openDialog]);

  const close = useCallback((result) => {
    setOpen(null);
    if (!result) {
      return;
    }
    store.followCorrection(followedCorrection(result));
    onToast?.(correctionToast(result));
  }, [store, onToast]);

  return { actions, open, close };
}
