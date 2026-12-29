import { useTranslation } from '../../i18n/useTranslation.js';
import { DASHBOARD_LAYOUTS } from './useDashboardLayout.js';

/**
 * The dashboard's page layout (#1527, epic #1502), frames A to C of
 * docs/design/teacher-activity-dashboard/. Each slot is a node the page
 * passes in:
 *
 * - `bar`: the sticky activity bar, with what goes right under it (the
 *   deadline notice, the toasts). It is drawn as a direct child of the
 *   page, which the bar sticks in and where it publishes
 *   `--activity-bar-height`.
 * - `rail`: the phase navigator and the context cards (05/12). From 1200 px
 *   (`layout` 'wide') it is the left column, 260 px wide, 320 px from
 *   1600 px. Below 1200 px ('narrow') it moves under the main area, where
 *   the rail draws its cards as collapsed sections.
 * - `phasePills`: the phases as pills, above the main tabs, below 1200 px
 *   only (05/12).
 * - `tabs`: the main tab set (DashboardTabs).
 * - `panel`: the response detail side panel (08/12), or null.
 * - `layout`: 'wide' or 'narrow' (useDashboardLayout).
 * - `railFolded`: the rail folded into phase dots while the panel is open
 *   from 1200 px (08/12); false until then.
 *
 * The rail keeps its state across the breakpoint: the grid's children are
 * keyed, so React moves the rail's element instead of mounting it again.
 */
export default function DashboardLayout({
  bar = null,
  rail = null,
  phasePills = null,
  tabs = null,
  panel = null,
  layout = DASHBOARD_LAYOUTS.WIDE,
  railFolded = false
}) {
  const { t } = useTranslation();
  const wide = layout !== DASHBOARD_LAYOUTS.NARROW;
  const gridClass = [
    'activity-dashboard-grid',
    wide ? 'activity-dashboard-two-columns' : 'activity-dashboard-one-column',
    panel && 'activity-dashboard-with-panel',
    wide && railFolded && 'activity-dashboard-rail-folded'
  ].filter(Boolean).join(' ');

  const railArea = rail && (
    <aside
      key="rail"
      className={wide ? 'activity-dashboard-rail' : 'activity-dashboard-sections'}
      aria-label={t(wide ? 'dashboard_rail_label' : 'dashboard_sections_label')}
    >
      {rail}
    </aside>
  );
  const main = (
    <div key="main" className="activity-dashboard-main">
      {!wide && phasePills}
      {tabs}
    </div>
  );
  const panelArea = panel && <div key="panel" className="activity-dashboard-panel-slot">{panel}</div>;

  return (
    <div className="activity-dashboard-page" data-layout={layout}>
      {bar}
      <div className={gridClass}>
        {wide ? [railArea, main, panelArea] : [main, panelArea, railArea]}
      </div>
    </div>
  );
}
