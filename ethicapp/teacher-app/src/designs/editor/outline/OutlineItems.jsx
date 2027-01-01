import { useTranslation } from '../../../i18n/useTranslation.js';
import { useReorderDrag } from '../common/useReorderDrag.js';
import { itemTypeLabel, outlineSummary } from '../items/registry.js';

/**
 * The selected phase's questions in the outline (#1555, frame A): code,
 * type and text; a click selects the question and opens its card, folded
 * or not (#1639), and the handle drags it within its phase.
 */
export default function OutlineItems({ store, state, slots, phase, onNavigate }) {
  const { t } = useTranslation();
  const { ItemProblemsMark } = slots;
  const items = phase.items;
  const { handleProps, rowProps } = useReorderDrag({
    keys: items.map((item) => item.key),
    onMove: (itemKey, toIndex) => store.moveItem(itemKey, toIndex),
    disabled: state.readOnly
  });

  if (items.length === 0) {
    return null;
  }

  return (
    <ol className="design-editor-outline-items">
      {items.map((item, index) => {
        const selected = state.selection.itemKey === item.key;
        const code = t('design_editor_item_code', { number: index + 1 });
        const type = itemTypeLabel(item.type);
        return (
          <li key={item.key} className={`design-editor-outline-item${selected ? ' is-selected' : ''}`} {...rowProps(item.key)}>
            <span className="design-editor-grip" title={t('design_editor_drag_item', { code })} aria-hidden="true" {...handleProps(item.key)}>
              <i className="fa-solid fa-grip-vertical" />
            </span>
            <button
              type="button"
              className="design-editor-outline-item-button"
              aria-current={selected ? 'true' : undefined}
              onClick={() => {
                store.revealItem(item.key);
                onNavigate?.();
              }}
            >
              <span className="design-editor-code">{code}</span>
              <i className={`${type.icon} design-editor-outline-item-icon`} title={t(type.labelKey)} aria-hidden="true" />
              <span className="visually-hidden">{t(type.labelKey)}</span>
              <span className="design-editor-outline-item-label">{outlineSummary(item) || t('design_editor_item_untitled')}</span>
            </button>
            <ItemProblemsMark state={state} itemKey={item.key} />
          </li>
        );
      })}
    </ol>
  );
}
