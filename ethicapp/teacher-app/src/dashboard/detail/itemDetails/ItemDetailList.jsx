import { useTranslation } from '../../../i18n/useTranslation.js';
import { itemDetailComponent } from './itemDetails.js';

/**
 * A phase's items in the response detail panel (#1531), each in a card
 * through its type's detail component (itemDetails.js).
 * @param {{
 *   items: Array<object>,
 *   answersOf: (item: object) => Array<object>,
 *   named?: boolean
 * }} props - `items` are phaseItems() entries; `answersOf(item)` gives the
 *     answers the item's card shows.
 */
export default function ItemDetailList({ items, answersOf, named = false }) {
  const { t } = useTranslation();

  if (items.length === 0) {
    return <p>{t('no_response')}</p>;
  }

  return (
    <div className="response-detail-questions">
      {items.map((item) => {
        const Detail = itemDetailComponent(item);
        return (
          <section key={item.itemInstanceId || item.number} className="card response-detail-question">
            <h5 className="card-header response-detail-question-title">{`${t('item_label')} ${item.number}`}</h5>
            <div className="card-body">
              <Detail item={item} answers={answersOf(item)} named={named} />
            </div>
          </section>
        );
      })}
    </div>
  );
}
