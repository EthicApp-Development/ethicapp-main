import { useTranslation } from '../../../i18n/useTranslation.js';
import { itemTypeLabel } from './itemTypeLabels.js';

/**
 * The inspector's "Pregunta" tab (slot `ItemInspector`, #1555). The
 * question's type for now; sub-issue 10 (#1558) owns this folder and puts
 * each type's settings here.
 *
 * Props: `{ store, state, phase, item, itemIndex }`.
 */
export default function ItemInspector({ item, itemIndex }) {
  const { t } = useTranslation();

  return (
    <p className="fw-semibold">
      {t('design_editor_item_code', { number: itemIndex + 1 })}
      {' · '}
      {t(itemTypeLabel(item.type).labelKey)}
    </p>
  );
}
