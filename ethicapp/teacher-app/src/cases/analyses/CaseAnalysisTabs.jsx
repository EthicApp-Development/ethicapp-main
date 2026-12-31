import { useId, useState } from 'react';
import {
  caseAnalysisIndicator,
  caseAnalysisTabTitle,
  hasCaseAnalysisGenerationRunning
} from '@ethicapp/teacher-helpers/case-analyses.js';
import { caseAnalysisServicesToAdd } from '@ethicapp/teacher-helpers/case-analysis-options.js';
import { caseAnalysesApi as defaultCaseAnalysesApi } from '../api/caseAnalysesApi.js';
import { externalServicesApi as defaultExternalServicesApi } from '../../designs/api/externalServicesApi.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import AddCaseAnalysisDialog from './AddCaseAnalysisDialog.jsx';
import CaseAnalysisPanel from './CaseAnalysisPanel.jsx';
import CaseTabList from './CaseTabList.jsx';
import RemoveCaseAnalysisDialog from './RemoveCaseAnalysisDialog.jsx';
import { caseTabIdPart, currentCaseTab } from './caseTabs.js';
import { useCaseAnalyses } from './useCaseAnalyses.js';
import { useCaseAnalysisServices } from './useCaseAnalysisServices.js';
import './case-analyses.scss';

const DEFAULT_APIS = Object.freeze({
  caseAnalysesApi: defaultCaseAnalysesApi,
  externalServicesApi: defaultExternalServicesApi
});

const NO_TABS = Object.freeze([]);

function TabPanel({ id, tabId, hidden, labelled, className = '', children }) {
  return (
    <div
      id={id}
      className={`case-tab-panel ${className}`.trim()}
      role={labelled ? 'tabpanel' : undefined}
      aria-labelledby={labelled ? tabId : undefined}
      hidden={hidden}
    >
      {children}
    </div>
  );
}

/**
 * The tabs of the case view with its analyses (#1605, epic #1504), the port
 * of the AngularJS `case-view-tabs` component (#651, #1039, #1040). The
 * case view (#1606) gives its fixed tabs; this adds one tab per analysis
 * chosen for the case between them, in the server's order, each with its
 * status, and for the case's creator "Add analysis" after the tab bar and
 * "Remove analysis" in each analysis's panel. A case with a single tab and
 * nothing to add shows no tab bar.
 *
 * The list of analyses (statuses, without documents) is read on mount and
 * every 5 s while a generation is in flight (caseAnalysesPoller.js); an
 * analysis's panel exists only while its tab is open, and reads the
 * analysis's document then.
 *
 * - `caseId`: the case.
 * - `isCreator`: whether the teacher created the case. Only the creator may
 *   read its analyses (the list answers no analysis to anyone else), add
 *   and remove them.
 * - `leadingTabs`, `trailingTabs`: the fixed tabs before and after the
 *   analyses, `{ key, label, icon?, count?, content, keepMounted?,
 *   className? }` (caseTabs.js names their keys). The first leading tab is
 *   the default one. A tab with `keepMounted` stays rendered, hidden, while
 *   another is open, as the AngularJS view keeps the case text; the others
 *   render only while open.
 * - `activeTab`, `onActiveTabChange(key)`: the open tab, by key (a fixed
 *   tab's or an analysis's service id), when the view keeps it. A key that
 *   is not among the tabs, such as an analysis not listed yet, shows the
 *   first tab. Without `activeTab` the component keeps its own.
 * - `onAnalysisRemoved({ serviceId, title })`: called once an analysis was
 *   removed, after the first tab opened, so the view can say so
 *   (`case_analysis_remove_notice`).
 * - `apis`: `{ caseAnalysesApi, externalServicesApi }`, for tests;
 *   `pollIntervalMs` and `logger` likewise.
 */
export default function CaseAnalysisTabs({
  caseId,
  isCreator = false,
  leadingTabs = NO_TABS,
  trailingTabs = NO_TABS,
  activeTab,
  onActiveTabChange,
  onAnalysisRemoved,
  apis = DEFAULT_APIS,
  pollIntervalMs,
  logger = console
}) {
  const { t, locale } = useTranslation();
  const baseId = useId();
  const { caseAnalysesApi, externalServicesApi } = apis;
  const { analyses, loaded, failed, poller } = useCaseAnalyses(caseId, { caseAnalysesApi, pollIntervalMs, logger });
  const services = useCaseAnalysisServices(isCreator, { externalServicesApi, locale, logger });
  const [ownTab, setOwnTab] = useState(null);
  // The open dialog, for the case it was opened on.
  const [adding, setAdding] = useState(null);
  const [removing, setRemoving] = useState(null);

  const analysisTabs = analyses.map((analysis) => {
    // case_analysis_status_processing, case_analysis_status_requested,
    // case_analysis_status_stuck, case_analysis_status_failed,
    // case_analysis_status_ready, case_analysis_status_ready_with_error,
    // case_analysis_status_unknown
    const indicator = caseAnalysisIndicator(analysis);
    return {
      key: analysis.serviceId,
      label: caseAnalysisTabTitle(analysis, locale),
      status: { iconClass: indicator.iconClass, text: t(indicator.statusKey) }
    };
  });
  const tabs = [...leadingTabs, ...analysisTabs, ...trailingTabs];
  const keys = tabs.map((tab) => tab.key);
  const current = currentCaseTab(keys, activeTab === undefined ? ownTab : activeTab);

  const select = (key) => {
    if (activeTab === undefined) {
      setOwnTab(key);
    }
    onActiveTabChange?.(key);
  };

  const chosenServiceIds = analyses.map((analysis) => analysis.serviceId);
  const canAddAnalysis = isCreator && loaded && !failed
    && caseAnalysisServicesToAdd(services, chosenServiceIds).length > 0;
  const hasTabBar = tabs.length > 1 || canAddAnalysis;

  const tabId = (key) => `${baseId}-tab-${caseTabIdPart(key)}`;
  const panelId = (key) => `${baseId}-panel-${caseTabIdPart(key)}`;

  // The list the dialog answered replaces this one, and the first new
  // analysis opens.
  const handleAdded = (added) => {
    const previousIds = new Set(adding.chosenServiceIds);
    setAdding(null);
    poller.replace(added);
    const first = added.find((analysis) => !previousIds.has(analysis.serviceId));
    if (first) {
      select(first.serviceId);
    }
  };

  const askToRemove = (serviceId) => {
    const analysis = analyses.find((entry) => entry.serviceId === serviceId);
    if (!isCreator || removing?.caseId === caseId || !analysis) {
      return;
    }
    setRemoving({
      caseId,
      serviceId,
      title: caseAnalysisTabTitle(analysis, locale),
      inFlight: hasCaseAnalysisGenerationRunning(analysis)
    });
  };

  // A list requested before the removal must not bring the tab back
  // (the poller drops it); the first tab opens.
  const handleRemoved = () => {
    const { serviceId, title } = removing;
    setRemoving(null);
    poller.remove(serviceId);
    select(keys[0] ?? null);
    onAnalysisRemoved?.({ serviceId, title });
  };

  const fixedPanel = (tab) => {
    const shown = tab.key === current;
    if (!shown && !tab.keepMounted) {
      return null;
    }
    return (
      <TabPanel
        key={tab.key}
        id={panelId(tab.key)}
        tabId={tabId(tab.key)}
        labelled={hasTabBar}
        hidden={!shown}
        className={tab.className}
      >
        {tab.content}
      </TabPanel>
    );
  };

  const openAnalysis = analyses.find((analysis) => analysis.serviceId === current) ?? null;

  return (
    <div className="case-tabs">
      {failed && (
        <div className="alert alert-warning d-flex flex-wrap align-items-center gap-2" role="alert">
          <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />
          <span>{t('case_analysis_list_failed')}</span>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => poller?.refresh()}>
            {t('case_analysis_retry')}
          </button>
        </div>
      )}

      {hasTabBar && (
        <div className="case-tabs-header">
          <CaseTabList
            tabs={tabs}
            current={current}
            onSelect={select}
            label={t('case_analysis_tabs_label')}
            tabId={tabId}
            panelId={panelId}
          />
          {canAddAnalysis && (
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm case-tabs-add-analysis"
              disabled={adding !== null}
              onClick={() => setAdding({ caseId, chosenServiceIds })}
            >
              <i className="fa-solid fa-plus me-1" aria-hidden="true" />
              {t('case_analysis_add_action')}
            </button>
          )}
        </div>
      )}

      {hasTabBar ? leadingTabs.map(fixedPanel) : fixedPanel(tabs[0] ?? { key: null })}

      {openAnalysis && (
        <TabPanel id={panelId(openAnalysis.serviceId)} tabId={tabId(openAnalysis.serviceId)} labelled>
          <CaseAnalysisPanel
            key={openAnalysis.serviceId}
            caseId={caseId}
            summary={openAnalysis}
            removable={isCreator}
            removing={removing?.caseId === caseId}
            onRemove={askToRemove}
            onGenerate={(serviceId) => poller.generate(serviceId)}
            onAnalysisChanged={(analysis) => poller.update(analysis)}
            caseAnalysesApi={caseAnalysesApi}
            logger={logger}
          />
        </TabPanel>
      )}

      {hasTabBar && trailingTabs.map(fixedPanel)}

      {adding?.caseId === caseId && (
        <AddCaseAnalysisDialog
          caseId={caseId}
          chosenServiceIds={adding.chosenServiceIds}
          onAdded={handleAdded}
          onCancel={() => setAdding(null)}
          apis={apis}
          logger={logger}
        />
      )}

      {removing?.caseId === caseId && (
        <RemoveCaseAnalysisDialog
          caseId={caseId}
          serviceId={removing.serviceId}
          title={removing.title}
          inFlight={removing.inFlight}
          onRemoved={handleRemoved}
          onCancel={() => setRemoving(null)}
          caseAnalysesApi={caseAnalysesApi}
          logger={logger}
        />
      )}
    </div>
  );
}
