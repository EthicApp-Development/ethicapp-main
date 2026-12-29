import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * The open question card's content (slot `ItemCardBody`, #1555): what the
 * participant reads. Read-only for now; sub-issue 10 (#1558) owns this
 * folder and gives each item type its card editor (frames A and C of
 * docs/design/design-editor/).
 *
 * Props: `{ store, state, phase, item, itemIndex }`.
 */
export default function ItemCardBody({ item }) {
  const { t } = useTranslation();
  const definition = item.definition ?? {};
  const text = typeof definition.q_text === 'string' ? definition.q_text : '';

  return (
    <div className="design-editor-item-body">
      {text.trim() === ''
        ? <p className="text-body-secondary mb-2">{t('design_editor_item_untitled')}</p>
        : <RichText text={text} contentType={definition.q_text_content_type} />}
      {item.type === 'semantic-differential' && (
        <p className="text-body-secondary small mb-0">
          {t('design_editor_item_poles', {
            left: definition.l_pole ?? '',
            right: definition.r_pole ?? '',
            points: definition.points ?? '?'
          })}
        </p>
      )}
    </div>
  );
}
