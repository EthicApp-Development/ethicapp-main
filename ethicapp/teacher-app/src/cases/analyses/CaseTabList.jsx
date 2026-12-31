import { useRef } from 'react';
import { caseTabForKey } from './caseTabs.js';

/**
 * The tab bar of the case view (#1605), the AngularJS `case-view-tabs` bar:
 * an accessible tab list (WAI-ARIA tabs with automatic activation) in
 * Bootstrap's tab styles, which scrolls sideways when the tabs do not fit.
 * The arrow keys, Home and End move between the tabs and open them; only
 * the open tab is in the tab order.
 *
 * - `tabs`: `{ key, label, icon?, count?, status? }`, in order. `icon` is a
 *   Font Awesome class shown before the label, `count` a number after it,
 *   and `status` an analysis's `{ iconClass, text }`: its icon, and its text
 *   for screen readers, after the label ("Case evaluation (Ready)").
 * - `current`, `onSelect(key)`.
 * - `label`: the tab list's accessible name.
 * - `tabId(key)`, `panelId(key)`: the elements' ids.
 */
export default function CaseTabList({ tabs, current, onSelect, label, tabId, panelId }) {
  const tabRefs = useRef(new Map());
  const keys = tabs.map((tab) => tab.key);

  const handleKeyDown = (event) => {
    const next = caseTabForKey(keys, current, event.key);
    if (next === null) {
      return;
    }
    event.preventDefault();
    onSelect(next);
    tabRefs.current.get(next)?.focus();
  };

  return (
    <div className="case-tabs-bar">
      <ul className="nav nav-tabs case-tabs-list" role="tablist" aria-label={label} onKeyDown={handleKeyDown}>
        {tabs.map((tab) => {
          const selected = tab.key === current;
          return (
            <li key={tab.key} className="nav-item" role="presentation">
              <button
                ref={(element) => {
                  if (element) {
                    tabRefs.current.set(tab.key, element);
                  } else {
                    tabRefs.current.delete(tab.key);
                  }
                }}
                type="button"
                role="tab"
                id={tabId(tab.key)}
                className={`nav-link${selected ? ' active' : ''}`}
                aria-selected={selected ? 'true' : 'false'}
                aria-controls={panelId(tab.key)}
                tabIndex={selected ? 0 : -1}
                onClick={() => onSelect(tab.key)}
              >
                {tab.icon && <i className={`${tab.icon} me-1`} aria-hidden="true" />}
                {tab.label}
                {tab.count !== undefined && tab.count !== null && (
                  <span className="case-tab-count">{` ${tab.count}`}</span>
                )}
                {tab.status && (
                  <>
                    <i className={`case-tab-status ${tab.status.iconClass}`} aria-hidden="true" title={tab.status.text} />
                    <span className="visually-hidden">{` (${tab.status.text})`}</span>
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
