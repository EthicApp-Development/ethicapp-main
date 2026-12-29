import { useId, useState } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';

/**
 * An item's column header, "I1 (1-5) *", as the AngularJS tables draw it
 * (#895, #956, #1423): the item's text shows on hover and keyboard focus, and
 * Escape hides it until the pointer and the focus leave; the range, the mark
 * of a required justification and the mark of a corrected item follow.
 * @param {{ item: object, alignEnd?: boolean }} props - `item` is a
 *     phaseItems() entry; `alignEnd` opens the tip leftwards, for the last
 *     column.
 */
export default function ItemColumnHeader({ item, alignEnd = false }) {
  const { t } = useTranslation();
  const tipId = useId();
  const [dismissed, setDismissed] = useState(false);
  const short = t('dashboard_item_short', { number: item.number });
  const label = `${t('item_label')} ${item.number}`;

  return (
    <>
      {item.plainText ? (
        <span
          className={`responses-item${alignEnd ? ' responses-item-end' : ''}${dismissed ? ' responses-item-dismissed' : ''}`}
          onMouseLeave={() => setDismissed(false)}
        >
          <button
            type="button"
            className="responses-item-header"
            aria-describedby={tipId}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setDismissed(true);
              }
            }}
            onBlur={() => setDismissed(false)}
          >
            <span aria-hidden="true">{short}</span>
            <span className="visually-hidden">{label}</span>
          </button>
          <span className="responses-item-tip" role="tooltip" id={tipId}>
            <span className="responses-item-tip-body">{item.plainText}</span>
          </span>
        </span>
      ) : (
        <abbr title={label}>{short}</abbr>
      )}
      {item.range > 0 && <span>{` (1-${item.range})`}</span>}
      {item.justify && <span className="text-danger">*</span>}
      {item.revision > 1 && (
        <span className="responses-item-revision ms-1" title={t('dashboard_item_corrected_hint', { revision: item.revision })}>
          <i className="fa-solid fa-pen-to-square" aria-hidden="true" />
          <span className="visually-hidden">{t('dashboard_item_corrected_hint', { revision: item.revision })}</span>
        </span>
      )}
    </>
  );
}
