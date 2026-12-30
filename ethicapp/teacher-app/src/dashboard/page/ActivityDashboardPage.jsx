import { useCallback, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { followTarget } from '../../designs/designLinks.js';
import { DEFAULT_DASHBOARD_TAB } from '../state/activityDashboard.js';
import { isDeadlineAdvance, isRestart } from '../state/phaseTransitionSync.js';
import { useTranslation } from '../../i18n/useTranslation.js';
import ActivityBar from '../bar/ActivityBar.jsx';
import DashboardToasts from '../bar/DashboardToasts.jsx';
import LastPhaseDeadlineNotice from '../bar/LastPhaseDeadlineNotice.jsx';
import { TOAST_TIMEOUTS_MS, useDashboardToasts } from '../bar/useDashboardToasts.js';
import ResponseDetailPanel from '../detail/ResponseDetailPanel.jsx';
import { useResponseDetail } from '../detail/useResponseDetail.js';
import DashboardRail from '../rail/DashboardRail.jsx';
import PhasePills from '../rail/PhasePills.jsx';
import { HiddenNamesProvider } from '../responses/hiddenNames.jsx';
import ResponsesView from '../responses/table/ResponsesView.jsx';
import { ACTIVITY_NOTICES, LOAD_STATUS } from '../state/activityStore.js';
import {
  useActivityNotice,
  useActivitySnapshot,
  useActivityStore,
  useSelectedPhase
} from '../state/hooks.js';
import { selectDescriptor, selectIsFinished, selectStudentCount } from '../state/selectors.js';
import ActivityDesignTab from '../tabs/ActivityDesignTab.jsx';
import CaseTab from '../tabs/CaseTab.jsx';
import { useActivityCase } from '../tabs/hooks.js';
import ParticipantsTab from '../tabs/ParticipantsTab.jsx';
import ActivityNotFound from './ActivityNotFound.jsx';
import DashboardLayout from './DashboardLayout.jsx';
import DashboardTabs from './DashboardTabs.jsx';
import { useActivityDocumentTitle } from './useActivityDocumentTitle.js';
import { useDashboardLayout } from './useDashboardLayout.js';

// The server answers 404 for an activity the teacher cannot open (#923);
// a refusal (403) means the same here.
const NOT_FOUND_STATUSES = new Set([403, 404]);

function sessionIdOf(param) {
  const id = Number(param);
  return /^\d+$/.test(String(param ?? '')) && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The activity dashboard (#1527, epic #1502), route `activities/:id`: the
 * React port of the AngularJS `#!/activities/:id`. It opens the activity's
 * store (src/dashboard/state/) and lays out its parts with DashboardLayout.
 */
export default function ActivityDashboardPage() {
  const { id } = useParams();
  const sessionId = sessionIdOf(id);

  if (sessionId === null) {
    return <ActivityNotFound />;
  }
  // Another activity gets a new store and starts on its own defaults.
  return <ActivityDashboard key={sessionId} sessionId={sessionId} />;
}

function ActivityDashboard({ sessionId }) {
  const { t } = useTranslation();
  const store = useActivityStore(sessionId);
  const state = useActivitySnapshot(store);
  // The phase the navigator, the pills and the table show (05/12, 06/12):
  // the navigator's choice, moved to each new phase when it starts.
  const phaseSelection = useSelectedPhase(store);
  // The response detail side panel (08/12): the row it shows, in the
  // selected phase, while the Respuestas tab is open.
  const detail = useResponseDetail(store, phaseSelection.selectedPhaseId);
  const { layout, railFolded } = useDashboardLayout({ panelOpen: detail.target !== null });
  const [mainTab, setMainTab] = useState(DEFAULT_DASHBOARD_TAB);
  const { toasts, showToast, dismissToast } = useDashboardToasts();
  const descriptor = selectDescriptor(state);
  // The bar's link to the reports page, a React route since #1580.
  const navigate = useNavigate();
  const openTarget = useCallback((target) => followTarget(target, navigate), [navigate]);

  useActivityDocumentTitle(descriptor);
  // The design's case (07/12): the Caso tab shows it, and is left out without one.
  const activityCase = useActivityCase(store);

  // Another tab closes the panel, as in the AngularJS dashboard.
  const { close: closeDetail, closeOnPhaseTransition: closeDetailOnTransition } = detail;
  const selectMainTab = useCallback((tab) => {
    setMainTab(tab);
    if (tab !== DEFAULT_DASHBOARD_TAB) {
      closeDetail();
    }
  }, [closeDetail]);

  // Starting the next phase always shows its responses, whoever started it
  // (decision of 2026-10-30); a restart keeps the tab. A phase that the
  // deadline started is also told in a toast. Either closes the side panel,
  // a restart only the panel of the restarted phase.
  useActivityNotice(store, ACTIVITY_NOTICES.PHASE_TRANSITION, useCallback((notice) => {
    closeDetailOnTransition(notice);
    if (isRestart(notice)) {
      return;
    }
    setMainTab(DEFAULT_DASHBOARD_TAB);
    if (isDeadlineAdvance(notice)) {
      showToast({
        type: 'info',
        messageKey: 'dashboard_phase_deadline_advanced_toast',
        params: { number: notice.phaseNumber },
        timeout: TOAST_TIMEOUTS_MS.DEADLINE_ADVANCE
      });
    }
  }, [showToast, closeDetailOnTransition]));

  if (state.status === LOAD_STATUS.FAILED && !descriptor) {
    if (NOT_FOUND_STATUSES.has(state.error?.status)) {
      return <ActivityNotFound />;
    }
    return (
      <div className="alert alert-danger m-3" role="alert">{t('dashboard_load_failed')}</div>
    );
  }

  // "Ocultar nombres" is page-level state (06/12): the table, and later the
  // side panel, the chat and the Participantes tab, name participants
  // through it. It starts off on every load.
  return (
    <HiddenNamesProvider store={store}>
      <DashboardLayout
        layout={layout}
        railFolded={railFolded}
        bar={(
          <>
            <ActivityBar store={store} sessionId={sessionId} onToast={showToast} openTarget={openTarget} />
            <LastPhaseDeadlineNotice store={store} isFinished={selectIsFinished(state) || state.pending.finish} />
            <DashboardToasts toasts={toasts} onDismiss={dismissToast} />
          </>
        )}
        // The phase navigator and the context cards (05/12); below 1200 px
        // the navigator is the pills, above the main tabs.
        rail={(
          <DashboardRail
            store={store}
            selectedPhaseId={phaseSelection.selectedPhaseId}
            onSelectPhase={phaseSelection.selectPhase}
            layout={layout}
            railFolded={railFolded}
          />
        )}
        phasePills={(
          <PhasePills
            store={store}
            selectedPhaseId={phaseSelection.selectedPhaseId}
            onSelectPhase={phaseSelection.selectPhase}
          />
        )}
        tabs={(
          <DashboardTabs
            selectedTab={mainTab}
            onSelectTab={selectMainTab}
            participantCount={selectStudentCount(state)}
            // The selected phase's toolbar and table (06/12); before the
            // first phase, how to start the activity.
            responses={(
              <ResponsesView
                store={store}
                phaseId={phaseSelection.selectedPhaseId}
                layout={layout}
                onOpenRow={detail.open}
                openDetail={detail.selection}
              />
            )}
            caseMaterial={activityCase ? <CaseTab caseId={activityCase.id} /> : null}
            design={<ActivityDesignTab store={store} onToast={showToast} />}
            participants={<ParticipantsTab store={store} />}
          />
        )}
        panel={detail.target && mainTab === DEFAULT_DASHBOARD_TAB ? (
          <ResponseDetailPanel store={store} target={detail.target} onNavigate={detail.open} onClose={detail.close} />
        ) : null}
      />
    </HiddenNamesProvider>
  );
}
