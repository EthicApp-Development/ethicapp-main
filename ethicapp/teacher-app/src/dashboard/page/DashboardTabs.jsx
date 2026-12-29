import { useId, useRef, useState } from 'react';
import { DEFAULT_DASHBOARD_TAB, dashboardTab } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { useTranslation } from '../../i18n/useTranslation.js';

/**
 * The dashboard's main tabs (#1527): Respuestas (the default), Caso, Diseño
 * and Participantes (n), an accessible tab set (WAI-ARIA tabs pattern) with
 * Bootstrap's tab styles. Each tab's content comes as a prop:
 *
 * - `responses`, `caseMaterial`, `design` and `participants`: the content
 *   of each tab. `caseMaterial` null leaves the Caso tab out, for an
 *   activity without a case, as the AngularJS dashboard does.
 * - `participantCount`: the number in "Participantes (n)".
 * - `selectedTab` and `onSelectTab(tab)`: the selected tab ("responses",
 *   "case", "design" or "participants"), when the page keeps it, as it does
 *   to go back to the responses when a phase starts. Without them, the tab
 *   set keeps its own selection, starting on the responses.
 *
 * Every panel stays mounted, and only the selected one shows, so the case
 * and the design are not read again on each visit. The arrow keys, Home
 * and End move between the tabs and select them.
 */
export default function DashboardTabs({
  responses = null,
  caseMaterial = null,
  design = null,
  participants = null,
  participantCount = 0,
  selectedTab,
  onSelectTab
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const [ownTab, setOwnTab] = useState(DEFAULT_DASHBOARD_TAB);
  const tabRefs = useRef(new Map());

  const tabs = [
    { key: 'responses', label: t('responses_title_text'), content: responses },
    caseMaterial !== null && { key: 'case', label: t('activity_case_tab_title'), content: caseMaterial },
    { key: 'design', label: t('activity_design_tab_title'), content: design },
    { key: 'participants', label: t('dashboard_participants_tab', { count: participantCount }), content: participants }
  ].filter(Boolean);

  const requested = dashboardTab(selectedTab === undefined ? ownTab : selectedTab);
  const current = tabs.some((tab) => tab.key === requested) ? requested : DEFAULT_DASHBOARD_TAB;

  const select = (key) => {
    if (selectedTab === undefined) {
      setOwnTab(key);
    }
    onSelectTab?.(key);
  };

  const handleKeyDown = (event) => {
    const index = tabs.findIndex((tab) => tab.key === current);
    const moves = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1
    };
    if (!(event.key in moves)) {
      return;
    }
    event.preventDefault();
    const next = tabs[moves[event.key]].key;
    select(next);
    tabRefs.current.get(next)?.focus();
  };

  const tabId = (key) => `${baseId}-tab-${key}`;
  const panelId = (key) => `${baseId}-panel-${key}`;

  return (
    <div className="activity-dashboard-tabs">
      <div
        className="nav nav-tabs activity-dashboard-tab-list"
        role="tablist"
        aria-label={t('dashboard_main_tabs_label')}
        onKeyDown={handleKeyDown}
      >
        {tabs.map((tab) => {
          const selected = tab.key === current;
          return (
            <button
              key={tab.key}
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
              onClick={() => select(tab.key)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.key}
          role="tabpanel"
          id={panelId(tab.key)}
          className="activity-dashboard-tab-panel"
          aria-labelledby={tabId(tab.key)}
          hidden={tab.key !== current}
          tabIndex={0}
        >
          {tab.content}
        </div>
      ))}
    </div>
  );
}
