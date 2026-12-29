import { useState } from 'react';
import { defaultPhaseContextExpanded } from '@ethicapp/teacher-helpers/activity-dashboard.js';
import { CaseVideosProvider } from '@ethicapp/shared/videos/CaseVideosContext.jsx';
import { useTranslation } from '../../i18n/useTranslation.js';
import { useActivitySnapshot } from '../state/hooks.js';
import { selectDescriptor } from '../state/selectors.js';
import ActivityCard from './ActivityCard.jsx';
import AiServicesCard from './AiServicesCard.jsx';
import { useDesignCase } from './hooks.js';
import PhaseDots from './PhaseDots.jsx';
import PhaseNavigator from './PhaseNavigator.jsx';
import { railApi } from './railApi.js';
import { RAIL_LAYOUTS } from './railData.js';
import ThisPhaseCard from './ThisPhaseCard.jsx';
import './dashboard-rail.scss';

function viewportWidth() {
  return typeof window === 'undefined' ? undefined : window.innerWidth;
}

/**
 * The activity dashboard's rail (#1528, epic #1502).
 *
 * - `layout="wide"` (from 1200 px): the left column, with the phase
 *   navigator and the cards "This phase", "AI services" and "Activity". "This
 *   phase" starts collapsed to its items below 1600 px.
 * - `layout="narrow"` (below 1200 px): the three cards as collapsed sections,
 *   for under the response area; the navigator is then PhasePills, which the
 *   page places above the main tabs.
 * - `railFolded` (wide only, at 1366 px with the side panel open): the 48 px
 *   strip of phase dots instead.
 *
 * `selectedPhaseId` and `onSelectPhase` are the page's useSelectedPhase
 * (src/dashboard/state/). `api` is for tests; the page's railApi otherwise.
 */
export default function DashboardRail({
  store,
  selectedPhaseId,
  onSelectPhase,
  layout = RAIL_LAYOUTS.WIDE,
  railFolded = false,
  api = railApi
}) {
  const { t } = useTranslation();
  const state = useActivitySnapshot(store);
  const descriptor = selectDescriptor(state);
  const designCase = useDesignCase(store, api, descriptor?.designId);
  const [phaseExpanded, setPhaseExpanded] = useState(() => defaultPhaseContextExpanded(viewportWidth()));
  const [openSections, setOpenSections] = useState({ phase: false, services: false, activity: false });
  const narrow = layout === RAIL_LAYOUTS.NARROW;

  const toggleSection = (name) => () => setOpenSections((open) => ({ ...open, [name]: !open[name] }));

  if (!narrow && railFolded) {
    return (
      <aside className="dashboard-rail dashboard-rail-folded" aria-label={t('dashboard_rail_label')}>
        <PhaseDots store={store} selectedPhaseId={selectedPhaseId} onSelectPhase={onSelectPhase} />
      </aside>
    );
  }

  return (
    <aside
      className={narrow ? 'dashboard-rail-sections' : 'dashboard-rail'}
      aria-label={t(narrow ? 'dashboard_sections_label' : 'dashboard_rail_label')}
    >
      {!narrow && <PhaseNavigator store={store} selectedPhaseId={selectedPhaseId} onSelectPhase={onSelectPhase} />}
      <CaseVideosProvider videos={designCase?.videos}>
        <ThisPhaseCard
          store={store}
          selectedPhaseId={selectedPhaseId}
          collapsible={narrow}
          open={openSections.phase}
          onToggle={toggleSection('phase')}
          expanded={phaseExpanded}
          onToggleExpanded={() => setPhaseExpanded((expanded) => !expanded)}
        />
      </CaseVideosProvider>
      <AiServicesCard
        store={store}
        api={api}
        selectedPhaseId={selectedPhaseId}
        collapsible={narrow}
        open={openSections.services}
        onToggle={toggleSection('services')}
      />
      <ActivityCard
        descriptor={descriptor}
        designCase={designCase}
        open={openSections.activity}
        onToggle={toggleSection('activity')}
      />
    </aside>
  );
}
