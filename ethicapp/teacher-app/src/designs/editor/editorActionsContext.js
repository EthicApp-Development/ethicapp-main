import { createContext, useContext } from 'react';

export const EditorActionsContext = createContext(null);

/**
 * The editor's actions that ask first or open something (#1555): every
 * place that offers an operation (the outline's rows and menus, the phase
 * header, the question cards, the phase pills) calls these, so each
 * operation behaves the same wherever it starts.
 *
 * - `requestDeletePhase(phaseKey)`: the confirmation of frame E, then the delete;
 * - `requestDeleteItem(itemKey)`: deletes, asking first when the phase's
 *   agents receive the question;
 * - `requestMovePhaseTo(phaseKey)`, `requestMoveItemTo(itemKey)`: "Mover a la
 *   posición…";
 * - `openInspector()`: shows the inspector (the drawer below 1200 px).
 */
export function useEditorActions() {
  const actions = useContext(EditorActionsContext);
  if (!actions) {
    throw new Error('useEditorActions() is used outside the design editor.');
  }
  return actions;
}
