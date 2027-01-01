// What the design editor has selected (#1555, epic #1505), and where the
// selection goes after each change. Plain functions, no React.
//
// A selection is `{ phaseKey, itemKey, tab }`:
// - `phaseKey` null: "Datos del diseño" (frame H of docs/design/design-editor/);
// - `itemKey`: the selected question of the phase, or null. It drives the
//   inspector's "Pregunta" tab, the outline's highlight and the preview's
//   mark; whether a question's card is open is the store's `foldedItems`
//   (#1639);
// - `tab`: the inspector's tab, "phase" or "item". The "Fase" tab may show
//   while a question stays open, after a click on a settings chip.
import { CHANGE_KINDS, findItem, findPhase } from '../model/index.js';

export const INSPECTOR_TABS = Object.freeze({
  PHASE: 'phase',
  ITEM: 'item'
});

export const DESIGN_DATA_SELECTION = Object.freeze({ phaseKey: null, itemKey: null, tab: INSPECTOR_TABS.PHASE });

/** The phase, with the inspector on its "Fase" tab. */
export function phaseSelection(phaseKey) {
  return { phaseKey, itemKey: null, tab: INSPECTOR_TABS.PHASE };
}

/** The question, in its phase, with the inspector on its "Pregunta" tab. */
export function itemSelection(phaseKey, itemKey) {
  return { phaseKey, itemKey, tab: INSPECTOR_TABS.ITEM };
}

/**
 * The selection as it stands in `document`: a question that is gone is dropped,
 * a phase that is gone goes back to the design's data, and a question's
 * phase is the one that holds it now.
 */
export function normalizeSelection(document, selection) {
  const current = selection ?? DESIGN_DATA_SELECTION;
  if (current.itemKey) {
    const found = findItem(document, current.itemKey);
    if (found) {
      return { phaseKey: found.phase.key, itemKey: current.itemKey, tab: current.tab ?? INSPECTOR_TABS.ITEM };
    }
  }
  if (current.phaseKey && findPhase(document, current.phaseKey)) {
    return phaseSelection(current.phaseKey);
  }
  return DESIGN_DATA_SELECTION;
}

// After a phase is deleted: the phase that took its place, else the one
// before it, else the design's data.
function afterPhaseDeleted(document, change) {
  const phases = Array.isArray(document?.phases) ? document.phases : [];
  const index = change.phaseNumber - 1;
  const next = phases[index] ?? phases[index - 1];
  return next ? phaseSelection(next.key) : DESIGN_DATA_SELECTION;
}

/**
 * Where the selection goes once `change` (the model's description) made
 * `document`:
 * - a phase added or copied is selected (frame D, note 1);
 * - a question added or copied is selected (its card opens, being new);
 * - after a delete, the phase that took the deleted phase's place, or the
 *   phase of the deleted question;
 * - anything else keeps the selection, normalized.
 */
export function selectionAfterChange(document, selection, change) {
  switch (change?.kind) {
    case CHANGE_KINDS.PHASE_ADDED:
    case CHANGE_KINDS.PHASE_DUPLICATED:
      return phaseSelection(change.phaseKey);
    case CHANGE_KINDS.PHASE_DELETED:
      return selection?.phaseKey === change.phaseKey
        ? afterPhaseDeleted(document, change)
        : normalizeSelection(document, selection);
    case CHANGE_KINDS.ITEM_ADDED:
    case CHANGE_KINDS.ITEM_DUPLICATED:
      return itemSelection(change.phaseKey, change.itemKey);
    case CHANGE_KINDS.ITEM_DELETED:
      return selection?.itemKey === change.itemKey
        ? phaseSelection(change.phaseKey)
        : normalizeSelection(document, selection);
    default:
      return normalizeSelection(document, selection);
  }
}
