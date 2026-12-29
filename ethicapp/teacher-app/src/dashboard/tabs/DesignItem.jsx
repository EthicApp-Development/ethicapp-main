import RichText from '@ethicapp/shared/rich-text/RichText.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';

// An item's scale and justification, as the AngularJS activity-design
// template lists them: "Poles · 1-7 · asks for a justification (Word
// minimum: 20)". Only what the item has.
function ItemDetails({ item }) {
  const { t } = useTranslation();
  const parts = [];
  if (item.leftPole || item.rightPole) {
    parts.push(`${item.leftPole ?? ''} – ${item.rightPole ?? ''}`);
  }
  if (item.range > 0) {
    parts.push(`1-${item.range}`);
  }
  if (item.justify) {
    parts.push(t('corrections_item_justified'));
  }
  if (parts.length === 0) {
    return null;
  }

  return (
    <p className="dashboard-design-item-details text-body-secondary">
      {parts.join(' · ')}
      {item.justify && item.minJustificationLength > 0 &&
        ` (${t('min_words_label')}: ${item.minJustificationLength})`}
    </p>
  );
}

/**
 * One item of a phase in the Diseño tab (#1530, epic #1502): its number
 * (I1, I2… as the response table's columns), its text and its details, and
 * "Edited" when the activity corrected it (epic #1414). `item` is an entry
 * of activityDesignView's `phase.items` (dashboard/tabs/activityDesignView.js).
 * With `onEdit` (11/12), "Edit" opens its change dialog when the item
 * carries the capability; `phaseNumber` names it for screen readers.
 * `footer` follows the item's details, as the design viewer's claim typology
 * of the question (#1554).
 */
export default function DesignItem({ item, phaseNumber = null, onEdit = null, footer = null }) {
  const { t } = useTranslation();

  return (
    <li className={`dashboard-design-item${item.edited ? ' is-edited' : ''}`}>
      <div className="dashboard-design-item-text">
        <span className="dashboard-design-item-number">{t('dashboard_item_short', { number: item.number })}</span>
        <RichText text={item.text} contentType={item.contentType} />
        {item.edited && (
          <span
            className="dashboard-chip dashboard-design-item-edited"
            title={t('dashboard_item_corrected_hint', { revision: item.revision })}
          >
            <i className="fa-solid fa-pen-to-square" aria-hidden="true" />
            {` ${t('corrections_item_corrected')}`}
            <span className="visually-hidden">
              {` (${t('dashboard_item_corrected_hint', { revision: item.revision })})`}
            </span>
          </span>
        )}
      </div>
      <ItemDetails item={item} />
      {onEdit && item.capabilities?.text && (
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm dashboard-design-item-action"
          aria-label={t('corrections_correct_item_label', { number: item.number, phase: phaseNumber })}
          onClick={() => onEdit(item)}
        >
          <i className="fa-solid fa-pen me-1" aria-hidden="true" />
          {t('corrections_correct_item')}
        </button>
      )}
      {footer}
    </li>
  );
}
