import { useEffect, useId, useRef } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { PANEL_WIDTHS, fittingViews, itemTypeLabelKey } from './registry.js';
import { isSelectionOf } from './selection.js';

// The type's name in the header: the entry's, else a known type's, else the
// type as the descriptor names it.
function typeLabel(t, result) {
  const key = result.entry.labelKey ?? itemTypeLabelKey(result.item.itemType);
  if (key) {
    return t(key);
  }
  return result.item.itemType || t('dashboard_item_type_other');
}

/**
 * One item's panel in Por ítem (frames G, H, J and K): the header with the
 * item's code, type and text (one line, all of it on hover), how many
 * answered, the switch between the views that fit the phase (only when more
 * than one fits), "⤢" to expand the panel to the whole main column and
 * "▦" to show the view as a plain table; then the view.
 * @param {{
 *   result: { item: object, text: string, entry: object, statistics: object, answered: number, participants: number },
 *   team: boolean,
 *   viewKey: string|null,
 *   onViewChange: (key: string) => void,
 *   asTable: boolean,
 *   onAsTableChange: (asTable: boolean) => void,
 *   expanded: boolean,
 *   onExpand: () => void,
 *   onCollapse: () => void,
 *   oneColumn: boolean,
 *   selection: object|null,
 *   onSelect: (selection: object) => void
 * }} props
 *     - `result`: the item's results (itemResults.js);
 *     - `team`: whether the phase has groups;
 *     - `viewKey`: the view the teacher chose, the first that fits otherwise;
 *     - `oneColumn`: whether the main column is under ONE_COLUMN_BELOW_PX;
 *     - `selection` and `onSelect`: the dashboard's selection (#1533). The
 *       view gets the selection only when it is a mark of this item in this
 *       view, and its `onSelect({ itemKey, markKey })` reaches `onSelect`
 *       with the item's instance and the view's key added.
 */
export default function ItemPanel({
  result,
  team,
  viewKey,
  onViewChange,
  asTable,
  onAsTableChange,
  expanded,
  onExpand,
  onCollapse,
  oneColumn,
  selection,
  onSelect
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const backRef = useRef(null);
  const { item, entry, statistics, answered, participants } = result;
  const views = fittingViews(entry, { team });
  const view = views.find((candidate) => candidate.key === viewKey) ?? views[0];
  const short = t('dashboard_item_short', { number: item.number });
  const wide = expanded || oneColumn || entry.panel.width === PANEL_WIDTHS.WIDE;
  const answeredText = t('dashboard_item_answered', { answered, participants });

  // The expanded panel takes the focus on its way back.
  useEffect(() => {
    if (expanded) {
      backRef.current?.focus();
    }
  }, [expanded]);

  const Body = asTable ? view?.table : view?.component;
  const viewSelection = view && isSelectionOf(selection, item) && selection.viewKey === view.key ? selection : null;
  const selectMark = ({ markKey }) => onSelect({
    itemKey: item.itemKey ?? null,
    itemInstanceId: item.itemInstanceId,
    viewKey: view.key,
    markKey
  });

  return (
    <section
      className={`card item-panel item-panel-${wide ? 'wide' : 'narrow'}${expanded ? ' item-panel-expanded' : ''}`}
      aria-labelledby={headingId}
      data-item-key={item.itemKey ?? undefined}
    >
      <div className="card-header item-panel-header">
        {expanded && (
          <button type="button" ref={backRef} className="btn btn-link btn-sm p-0 item-panel-back" onClick={onCollapse}>
            {`← ${t('dashboard_item_all_items')}`}
          </button>
        )}
        <h4 className="item-panel-heading" id={headingId}>
          <span className="item-panel-code">
            <span aria-hidden="true">{short}</span>
            <span className="visually-hidden">{`${t('item_label')} ${item.number}: `}</span>
          </span>
          <span className="item-panel-text" title={result.text || undefined}>{result.text}</span>
        </h4>
        <span className="badge rounded-pill border text-body-secondary bg-body fw-normal item-panel-type">
          {typeLabel(t, result)}
        </span>
        {views.length > 1 && (
          <div className="btn-group btn-group-sm item-panel-views" role="group" aria-label={t('dashboard_item_views_label')}>
            {views.map((candidate) => (
              <button
                type="button"
                key={candidate.key}
                className={`btn ${candidate === view ? 'btn-primary' : 'btn-outline-secondary'}`}
                aria-pressed={candidate === view}
                onClick={() => onViewChange(candidate.key)}
              >
                {t(candidate.label)}
              </button>
            ))}
          </div>
        )}
        <span className="item-panel-answered small text-body-secondary" title={answeredText}>
          <span aria-hidden="true">{`${answered}/${participants}`}</span>
          <span className="visually-hidden">{answeredText}</span>
        </span>
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm item-panel-tool"
          aria-pressed={expanded}
          aria-label={t(expanded ? 'dashboard_item_all_items' : 'dashboard_item_expand')}
          title={t(expanded ? 'dashboard_item_all_items' : 'dashboard_item_expand')}
          onClick={expanded ? onCollapse : onExpand}
        >
          <span aria-hidden="true">{expanded ? '⤡' : '⤢'}</span>
        </button>
        <button
          type="button"
          className="btn btn-outline-secondary btn-sm item-panel-tool"
          aria-pressed={asTable}
          aria-label={t('dashboard_item_show_table')}
          title={t('dashboard_item_show_table')}
          onClick={() => onAsTableChange(!asTable)}
        >
          <span aria-hidden="true">▦</span>
        </button>
      </div>
      <div className="card-body item-panel-body">
        {Body && <Body definition={item} statistics={statistics} selection={viewSelection} onSelect={selectMark} />}
      </div>
    </section>
  );
}
