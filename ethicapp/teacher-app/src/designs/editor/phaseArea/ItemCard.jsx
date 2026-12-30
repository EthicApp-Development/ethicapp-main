import { itemLimitReachedNote } from '@ethicapp/teacher-helpers/item-type-limit-messages.js';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { duplicateItemRefusal } from '../../model/index.js';
import ActionMenu from '../common/ActionMenu.jsx';
import { itemMenuActions } from '../common/menuActions.js';
import { useEditorActions } from '../editorActionsContext.js';
import { itemTypeLabel, outlineSummary } from '../items/registry.js';

/**
 * A question of the phase as a card (#1555, frame A of
 * docs/design/design-editor/): its code, type and text, and its actions,
 * duplicate, delete and "⋯" (move up, down or to a position; "Ajustes"
 * below 1200 px). The selected card is open, with the `ItemCardBody` slot;
 * the others stay one line. The handle drags it within its phase.
 */
export default function ItemCard({
  store, state, slots, phase, item, itemIndex, narrow, dragRowProps, dragHandleProps
}) {
  const { t } = useTranslation();
  const actions = useEditorActions();
  const { ItemProblemsMark, ItemCardBody } = slots;
  const selected = state.selection.itemKey === item.key;
  const code = t('design_editor_item_code', { number: itemIndex + 1 });
  const type = itemTypeLabel(item.type);
  const duplicateRefusal = duplicateItemRefusal(state.document, item.key);
  const limitNote = duplicateRefusal ? itemLimitReachedNote(item.type) : null;
  const openSettings = () => {
    store.selectItem(item.key);
    actions.openInspector();
  };

  return (
    <li className={`design-editor-item${selected ? ' is-selected' : ''}`} {...dragRowProps}>
      <article className="card" aria-label={code}>
        <div className="card-header design-editor-item-head">
          <span className="design-editor-grip" title={t('design_editor_drag_item', { code })} aria-hidden="true" {...dragHandleProps}>
            <i className="fa-solid fa-grip-vertical" />
          </span>
          <button
            type="button"
            className="design-editor-item-toggle"
            aria-expanded={selected ? 'true' : 'false'}
            onClick={() => (selected ? store.selectPhase(phase.key) : store.selectItem(item.key))}
          >
            <span className="design-editor-code">{code}</span>
            <span className="design-editor-type-tag">
              <i className={`${type.icon} me-1`} aria-hidden="true" />
              {t(type.labelKey)}
            </span>
            {!selected && (
              <span className="design-editor-item-label">{outlineSummary(item) || t('design_editor_item_untitled')}</span>
            )}
          </button>
          <ItemProblemsMark state={state} itemKey={item.key} />
          <div className="design-editor-item-actions">
            <button
              type="button"
              className="btn btn-sm btn-light design-editor-icon-button"
              aria-label={t('design_editor_duplicate_item_label', { code })}
              title={limitNote ? t(limitNote.key, limitNote.params) : t('design_editor_duplicate_item_label', { code })}
              disabled={state.readOnly || Boolean(duplicateRefusal)}
              onClick={() => store.duplicateItem(item.key)}
            >
              <i className="fa-regular fa-copy" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-light design-editor-icon-button"
              aria-label={t('design_editor_delete_item_label', { code })}
              title={t('design_editor_delete_item_label', { code })}
              disabled={state.readOnly}
              onClick={() => actions.requestDeleteItem(item.key)}
            >
              <i className="fa-regular fa-trash-can" aria-hidden="true" />
            </button>
            <ActionMenu
              label={t('design_editor_item_menu_label', { code })}
              actions={itemMenuActions({
                store,
                actions,
                t,
                itemKey: item.key,
                itemIndex,
                itemCount: phase.items.length,
                readOnly: state.readOnly,
                onSettings: narrow ? openSettings : null
              })}
            />
          </div>
        </div>
        {selected && (
          <div className="card-body">
            <ItemCardBody store={store} state={state} phase={phase} item={item} itemIndex={itemIndex} />
          </div>
        )}
      </article>
    </li>
  );
}
