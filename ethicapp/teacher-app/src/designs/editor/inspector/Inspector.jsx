import { useId } from 'react';
import { useTranslation } from '../../../i18n/useTranslation.js';
import { findItem, findPhase } from '../../model/index.js';
import { INSPECTOR_TABS } from '../editorSelection.js';
import DesignSummary from './DesignSummary.jsx';

/**
 * The inspector (#1555, frames A, B and H of docs/design/design-editor/):
 * the settings of the selection. With a phase selected, the "Fase" and
 * "Pregunta Í*n*" tabs, filled by the slots of sub-issues 09 and 10; with
 * "Datos del diseño", the design's summary. `showTitle` false lets the drawer
 * name it with its own heading instead.
 */
export default function Inspector({ store, state, slots, showTitle = true }) {
  const { t } = useTranslation();
  const baseId = useId();
  const { document, selection } = state;
  const phaseFound = selection.phaseKey ? findPhase(document, selection.phaseKey) : null;

  if (!phaseFound) {
    return (
      <div className="design-editor-inspector-body">
        {showTitle && <h2 className="h6 design-editor-area-title">{t('design_editor_summary_title')}</h2>}
        <DesignSummary document={document} />
      </div>
    );
  }

  const itemFound = selection.itemKey ? findItem(document, selection.itemKey) : null;
  const tab = itemFound && selection.tab === INSPECTOR_TABS.ITEM ? INSPECTOR_TABS.ITEM : INSPECTOR_TABS.PHASE;
  const tabs = [
    { id: INSPECTOR_TABS.PHASE, label: t('design_editor_tab_phase'), disabled: false },
    {
      id: INSPECTOR_TABS.ITEM,
      label: itemFound
        ? t('design_editor_tab_item', { code: t('design_editor_item_code', { number: itemFound.itemNumber }) })
        : t('design_editor_tab_item_none'),
      disabled: !itemFound
    }
  ];
  const { PhaseInspector, ItemInspector } = slots;

  return (
    <div className="design-editor-inspector-body">
      <div className="nav nav-tabs design-editor-inspector-tabs" role="tablist" aria-label={t('design_editor_inspector_label')}>
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            id={`${baseId}-${entry.id}-tab`}
            aria-controls={`${baseId}-panel`}
            aria-selected={tab === entry.id ? 'true' : 'false'}
            tabIndex={tab === entry.id ? 0 : -1}
            className={`nav-link${tab === entry.id ? ' active' : ''}`}
            disabled={entry.disabled}
            onClick={() => store.showInspectorTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div
        className="design-editor-inspector-panel"
        role="tabpanel"
        id={`${baseId}-panel`}
        aria-labelledby={`${baseId}-${tab}-tab`}
      >
        {tab === INSPECTOR_TABS.ITEM ? (
          <ItemInspector
            store={store}
            state={state}
            phase={itemFound.phase}
            item={itemFound.item}
            itemIndex={itemFound.itemIndex}
          />
        ) : (
          <PhaseInspector store={store} state={state} phase={phaseFound.phase} phaseIndex={phaseFound.phaseIndex} />
        )}
      </div>
    </div>
  );
}
