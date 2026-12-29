// The actions of the "⋯" menus of the design editor (#1555, frame D of
// docs/design/design-editor/): a phase's (the outline's rows) and a
// question's (its card), as ActionMenu takes them. The phase header and the
// card's own buttons call the same store actions.

/**
 * @param {{ store: object, actions: object, t: Function, phaseKey: string,
 *     phaseIndex: number, phaseCount: number, readOnly: boolean }} options
 */
export function phaseMenuActions({ store, actions, t, phaseKey, phaseIndex, phaseCount, readOnly }) {
  return [
    {
      id: 'duplicate',
      label: t('design_editor_duplicate_phase'),
      icon: 'fa-regular fa-copy',
      disabled: readOnly,
      onSelect: () => store.duplicatePhase(phaseKey)
    },
    {
      id: 'move-up',
      label: t('design_editor_move_up'),
      icon: 'fa-solid fa-arrow-up',
      disabled: readOnly || phaseIndex === 0,
      onSelect: () => store.movePhase(phaseKey, phaseIndex - 1)
    },
    {
      id: 'move-down',
      label: t('design_editor_move_down'),
      icon: 'fa-solid fa-arrow-down',
      disabled: readOnly || phaseIndex >= phaseCount - 1,
      onSelect: () => store.movePhase(phaseKey, phaseIndex + 1)
    },
    {
      id: 'move-to',
      label: t('design_editor_move_to_position'),
      icon: 'fa-solid fa-arrow-right-arrow-left',
      disabled: readOnly || phaseCount < 2,
      onSelect: () => actions.requestMovePhaseTo(phaseKey)
    },
    {
      id: 'delete',
      label: t('design_editor_delete_phase'),
      icon: 'fa-regular fa-trash-can',
      danger: true,
      separatorBefore: true,
      disabled: readOnly,
      onSelect: () => actions.requestDeletePhase(phaseKey)
    }
  ];
}

/**
 * @param {{ store: object, actions: object, t: Function, itemKey: string,
 *     itemIndex: number, itemCount: number, readOnly: boolean,
 *     onSettings?: Function }} options - `onSettings`: "Ajustes", below
 *     1200 px, where the inspector is a drawer.
 */
export function itemMenuActions({ store, actions, t, itemKey, itemIndex, itemCount, readOnly, onSettings = null }) {
  const list = [
    {
      id: 'move-up',
      label: t('design_editor_move_up'),
      icon: 'fa-solid fa-arrow-up',
      disabled: readOnly || itemIndex === 0,
      onSelect: () => store.moveItem(itemKey, itemIndex - 1)
    },
    {
      id: 'move-down',
      label: t('design_editor_move_down'),
      icon: 'fa-solid fa-arrow-down',
      disabled: readOnly || itemIndex >= itemCount - 1,
      onSelect: () => store.moveItem(itemKey, itemIndex + 1)
    },
    {
      id: 'move-to',
      label: t('design_editor_move_to_position'),
      icon: 'fa-solid fa-arrow-right-arrow-left',
      disabled: readOnly || itemCount < 2,
      onSelect: () => actions.requestMoveItemTo(itemKey)
    }
  ];
  if (onSettings) {
    list.push({
      id: 'settings',
      label: t('design_editor_settings'),
      icon: 'fa-solid fa-sliders',
      separatorBefore: true,
      onSelect: onSettings
    });
  }
  return list;
}
