import { useMemo, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { findItem, findPhase } from '../model/index.js';
import ItemDeleteDialog from './common/ItemDeleteDialog.jsx';
import { itemIsAgentContext } from './common/itemContext.js';
import MoveToPositionDialog from './common/MoveToPositionDialog.jsx';
import PhaseDeleteDialog from './common/PhaseDeleteDialog.jsx';
import { EditorActionsContext } from './editorActionsContext.js';

/**
 * Provides the editor's actions that ask first or open something
 * (editorActionsContext.js), and renders the dialogs they open (#1555).
 */
export default function EditorActionsProvider({ store, state, onOpenInspector, children }) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState(null);
  const close = () => setDialog(null);

  const actions = useMemo(() => ({
    requestDeletePhase: (phaseKey) => setDialog({ kind: 'delete-phase', phaseKey }),
    requestDeleteItem(itemKey) {
      const { document } = store.getState();
      const found = findItem(document, itemKey);
      if (found && itemIsAgentContext(found.phase, itemKey)) {
        setDialog({ kind: 'delete-item', itemKey });
      } else {
        store.deleteItem(itemKey);
      }
    },
    requestMovePhaseTo: (phaseKey) => setDialog({ kind: 'move-phase', phaseKey }),
    requestMoveItemTo: (itemKey) => setDialog({ kind: 'move-item', itemKey }),
    openInspector: () => onOpenInspector?.()
  }), [store, onOpenInspector]);

  let content = null;
  const { document } = state;
  if (dialog?.kind === 'delete-phase' && findPhase(document, dialog.phaseKey)) {
    content = (
      <PhaseDeleteDialog
        document={document}
        phaseKey={dialog.phaseKey}
        onCancel={close}
        onConfirm={() => {
          close();
          store.deletePhase(dialog.phaseKey);
        }}
      />
    );
  } else if (dialog?.kind === 'delete-item' && findItem(document, dialog.itemKey)) {
    const found = findItem(document, dialog.itemKey);
    content = (
      <ItemDeleteDialog
        code={t('design_editor_item_code', { number: found.itemNumber })}
        onCancel={close}
        onConfirm={() => {
          close();
          store.deleteItem(dialog.itemKey);
        }}
      />
    );
  } else if (dialog?.kind === 'move-phase' && findPhase(document, dialog.phaseKey)) {
    const found = findPhase(document, dialog.phaseKey);
    content = (
      <MoveToPositionDialog
        title={t('design_editor_move_phase_title', { number: found.phaseNumber })}
        count={document.phases.length}
        currentIndex={found.phaseIndex}
        onCancel={close}
        onMove={(toIndex) => {
          close();
          store.movePhase(dialog.phaseKey, toIndex);
        }}
      />
    );
  } else if (dialog?.kind === 'move-item' && findItem(document, dialog.itemKey)) {
    const found = findItem(document, dialog.itemKey);
    content = (
      <MoveToPositionDialog
        title={t('design_editor_move_item_title', { code: t('design_editor_item_code', { number: found.itemNumber }) })}
        count={found.phase.items.length}
        currentIndex={found.itemIndex}
        onCancel={close}
        onMove={(toIndex) => {
          close();
          store.moveItem(dialog.itemKey, toIndex);
        }}
      />
    );
  }

  return (
    <EditorActionsContext.Provider value={actions}>
      {children}
      {content}
    </EditorActionsContext.Provider>
  );
}
