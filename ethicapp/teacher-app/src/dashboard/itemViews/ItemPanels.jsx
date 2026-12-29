// The "Por ítem" view of the Respuestas tab (#1532, epic #1502), frames G to
// K of the dashboard proposal (docs/design/teacher-activity-dashboard/): one
// panel per item of the selected phase, in the item's order, each drawn by
// its type's views (registry.js). Two narrow panels go to a row and a wide
// one takes the row; below ONE_COLUMN_BELOW_PX of main column, every panel
// takes the row. "⤢" gives one panel the whole column.
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useActivitySnapshot } from '../state/hooks.js';
import ItemPanel from './ItemPanel.jsx';
import { selectPhaseItemResults } from './itemResults.js';
import { useOneColumn } from './useOneColumn.js';
import './item-views.scss';

const NO_PANEL_STATE = Object.freeze({ viewKey: null, asTable: false });

function panelKey(item) {
  return String(item.itemInstanceId || item.number);
}

/**
 * The panels of the phase `phaseId`. The page keys this component by phase,
 * so the expanded panel and each panel's view start over in another phase.
 * @param {{
 *   store: object,
 *   phaseId: number,
 *   phase: object,
 *   selection?: object|null,
 *   onSelect?: (selection: object) => void
 * }} props
 *     - `store`: the activity store (useActivityStore);
 *     - `phase`: the phase's data (usePhaseData);
 *     - `selection` and `onSelect`: the dashboard's selection (#1533,
 *       useItemSelection), `{ itemKey, itemInstanceId, viewKey, markKey,
 *       label, participantIds }` or null, and what selects a mark, called
 *       with `{ itemKey, itemInstanceId, viewKey, markKey }`.
 */
export default function ItemPanels({ store, phaseId, phase, selection = null, onSelect }) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const results = selectPhaseItemResults(state, phaseId, phase);
  const team = phase.descriptor?.mode === 'team';
  const rootRef = useRef(null);
  const oneColumn = useOneColumn(rootRef);
  const [expandedKey, setExpandedKey] = useState(null);
  const [panelStates, setPanelStates] = useState({});
  // The panel whose "⤢" takes the focus back once its expansion closes.
  const returnFocusKey = useRef(null);

  const select = useCallback((next) => onSelect?.(next), [onSelect]);
  const updatePanel = (key, change) => setPanelStates((previous) => ({
    ...previous,
    [key]: { ...NO_PANEL_STATE, ...previous[key], ...change }
  }));

  const expanded = results.find((result) => panelKey(result.item) === expandedKey) ?? null;
  const shown = expanded ? [expanded] : results;

  const collapse = (key) => {
    returnFocusKey.current = key;
    setExpandedKey(null);
  };
  const focusOnReturn = (key) => (element) => {
    if (element && returnFocusKey.current === key) {
      returnFocusKey.current = null;
      element.querySelector('.item-panel-tool')?.focus();
    }
  };

  return (
    <div
      ref={rootRef}
      className={`item-panels${oneColumn ? ' item-panels-one-column' : ''}`}
      role="region"
      aria-label={t('dashboard_item_panels_label')}
    >
      {shown.map((result) => {
        const key = panelKey(result.item);
        const panelState = panelStates[key] ?? NO_PANEL_STATE;
        return (
          <div className="item-panel-slot" key={key} ref={focusOnReturn(key)}>
            <ItemPanel
              result={result}
              team={team}
              viewKey={panelState.viewKey}
              onViewChange={(viewKey) => updatePanel(key, { viewKey })}
              asTable={panelState.asTable}
              onAsTableChange={(asTable) => updatePanel(key, { asTable })}
              expanded={expanded !== null}
              onExpand={() => setExpandedKey(key)}
              onCollapse={() => collapse(key)}
              oneColumn={oneColumn}
              selection={selection}
              onSelect={select}
            />
          </div>
        );
      })}
    </div>
  );
}
