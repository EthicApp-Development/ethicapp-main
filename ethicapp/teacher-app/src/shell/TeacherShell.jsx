import { useEffect, useState } from 'react';
import { Outlet, useMatches } from 'react-router';
import SessionExpiredNotice from '../api/SessionExpiredNotice.jsx';
import TeacherSidebar from './TeacherSidebar.jsx';
import TeacherTopbar from './TeacherTopbar.jsx';
import { useShellData } from './useShellData.js';
import { useShellViewport } from './useShellViewport.js';

const SIDEBAR_ID = 'teacher-sidebar';

// Changes on each page load, as the AngularJS shell's avatar token does.
const PAGE_LOAD_TOKEN = Date.now();

// A route asks for the icons-only sidebar with `handle: { sidebarCollapsed:
// true }`, as the design editor will (docs/design/design-editor/README.md,
// decision 5).
function useRouteCollapsesSidebar() {
  return useMatches().some((match) => match.handle?.sidebarCollapsed === true);
}

/**
 * The React teacher shell (#1511, epic #1501), a copy of the AngularJS shell
 * (backend/views/home.ejs, custom.css): the top bar, the sidebar, the session
 * expiry notice and the page in `<main>`.
 *
 * The toggle works as the AngularJS one does: one press flips both the
 * icons-only sidebar of wide viewports and the sliding sidebar of narrow
 * ones; the backdrop, a section link and Escape close the sliding sidebar.
 */
export default function TeacherShell() {
  const { profile, session } = useShellData();
  const viewport = useShellViewport();
  const routeCollapsed = useRouteCollapsesSidebar();
  const [collapsed, setCollapsed] = useState(routeCollapsed);
  const [collapsedRoute, setCollapsedRoute] = useState(routeCollapsed);
  const [open, setOpen] = useState(false);

  // A route that asks for icons only, or stops asking, resets the sidebar.
  if (collapsedRoute !== routeCollapsed) {
    setCollapsedRoute(routeCollapsed);
    setCollapsed(routeCollapsed);
  }

  const narrow = viewport === 'narrow';

  useEffect(() => {
    if (!open || !narrow) {
      return undefined;
    }

    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [open, narrow]);

  const toggleNavigation = () => {
    setCollapsed((value) => !value);
    setOpen((value) => !value);
  };
  const closeNarrowNavigation = () => setOpen(false);

  // Medium viewports always show icons only.
  let navigationExpanded = !collapsed;
  if (narrow) {
    navigationExpanded = open;
  } else if (viewport === 'medium') {
    navigationExpanded = false;
  }

  const impersonating = session?.impersonating === true;
  const workspaceClass = [
    'teacher-workspace',
    impersonating && 'teacher-workspace-admin-inspection',
    collapsed && 'teacher-sidebar-collapsed',
    open && 'teacher-sidebar-open'
  ].filter(Boolean).join(' ');

  return (
    <div className={workspaceClass}>
      <TeacherTopbar
        profile={profile}
        impersonating={impersonating}
        avatarToken={PAGE_LOAD_TOKEN}
        sidebarId={SIDEBAR_ID}
        navigationExpanded={navigationExpanded}
        onToggleNavigation={toggleNavigation}
      />

      <div className="teacher-mobile-backdrop" aria-hidden="true" onClick={closeNarrowNavigation} />

      <TeacherSidebar id={SIDEBAR_ID} hidden={narrow && !open} onNavigate={closeNarrowNavigation} />

      <main className="teacher-main">
        <div className="teacher-main-inner">
          <SessionExpiredNotice />
          <Outlet />
        </div>
      </main>
    </div>
  );
}
