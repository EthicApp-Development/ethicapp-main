import { correctionsApi } from './correctionsApi.js';
import ItemCorrectionDialog from './ItemCorrectionDialog.jsx';
import PhaseInstructionsDialog from './PhaseInstructionsDialog.jsx';
import PhaseItemsDialog from './PhaseItemsDialog.jsx';
import { CORRECTION_DIALOGS } from './useDesignCorrections.js';

/**
 * The Diseño tab's open change dialog (#1534, epic #1502): `open` as
 * useDesignCorrections gives it, or null for none. `onClose(result)` gets
 * what the dialog saved, or null.
 */
export default function DesignCorrectionDialog({ store, open, onClose, api = correctionsApi }) {
  if (!open) {
    return null;
  }

  const common = {
    store,
    api,
    phase: open.phase,
    designId: open.designId,
    designPhases: open.designPhases,
    onClose
  };
  if (open.kind === CORRECTION_DIALOGS.ITEM) {
    return <ItemCorrectionDialog {...common} item={open.item} />;
  }
  if (open.kind === CORRECTION_DIALOGS.INSTRUCTIONS) {
    return <PhaseInstructionsDialog {...common} />;
  }
  return <PhaseItemsDialog {...common} />;
}
