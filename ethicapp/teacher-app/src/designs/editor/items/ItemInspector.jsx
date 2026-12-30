import { useTranslation } from '../../../i18n/useTranslation.js';
import { itemEditorOf, itemTypeLabel } from './registry.js';
import { UnsupportedItemInspector } from './UnsupportedItem.jsx';
import './design-editor-items.scss';

/**
 * The inspector's "Pregunta" tab (slot `ItemInspector`, #1555, #1558): the
 * question's code and type, then how it behaves, from the inspector of its
 * type in the registry (registry.js). Each question gets its own instance,
 * so a field's draft never passes to another question.
 *
 * Props: `{ store, state, phase, item, itemIndex }`.
 */
export default function ItemInspector(props) {
  const { t } = useTranslation();
  const { item, itemIndex } = props;
  const editor = itemEditorOf(item);
  const Inspector = editor ? editor.inspector : UnsupportedItemInspector;

  return (
    <>
      <p className="fw-semibold">
        {t('design_editor_item_code', { number: itemIndex + 1 })}
        {' · '}
        {t(itemTypeLabel(item.type).labelKey)}
      </p>
      <Inspector key={item.key} {...props} />
    </>
  );
}
