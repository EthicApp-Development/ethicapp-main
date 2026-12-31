import { createBrowserRouter, Navigate } from 'react-router';
import TeacherShell from '../shell/TeacherShell.jsx';
import { replaceLegacyHashUrl } from './legacyHashRoutes.js';

// The app is served under Vite's base (/teacher/), and the backend answers
// every client route below it with index.html, so routes here are relative
// to that base.
const basename = import.meta.env.BASE_URL.replace(/\/$/, '');

// Development-only pages. Vite replaces import.meta.env.DEV with false in a
// production build, so this branch and the pages it imports are left out of
// the bundle.
const devRoutes = [];

if (import.meta.env.DEV) {
  devRoutes.push({
    // The /teacher socket and the API client, on the stack (#1510).
    path: 'dev/realtime',
    lazy: async () => ({ Component: (await import('../dev/RealtimeDevPage.jsx')).default })
  }, {
    // An activity's dashboard state as it follows the activity (#1526).
    path: 'dev/activity/:id',
    lazy: async () => ({ Component: (await import('../dev/ActivityStateDevPage.jsx')).default })
  }, {
    // The shared rich text editor with a made-up case (#1550).
    path: 'dev/rich-text',
    lazy: async () => ({ Component: (await import('../dev/RichTextEditorDevPage.jsx')).default })
  });
}

// Every page is drawn inside the teacher shell (#1511). A route that wants the
// icons-only sidebar sets `handle: { sidebarCollapsed: true }`.
export const teacherRoutes = [
  {
    element: <TeacherShell />,
    children: [
      ...devRoutes,
      {
        // The teacher's home (#1584, epic #1503), where sign-in lands.
        index: true,
        lazy: async () => ({ Component: (await import('../home/TeacherHomePage.jsx')).default })
      },
      {
        // The Activities page (#1579, epic #1503).
        path: 'activities',
        lazy: async () => ({ Component: (await import('../activities/list/ActivitiesPage.jsx')).default })
      },
      {
        // The launch wizard (#1581, epic #1503). React Router ranks these
        // static segments above the dashboard's `activities/:id`.
        path: 'activities/new',
        lazy: async () => ({ Component: (await import('../activities/launch/LaunchWizardPage.jsx')).default })
      },
      {
        path: 'activities/new/:designId',
        lazy: async () => ({ Component: (await import('../activities/launch/LaunchWizardPage.jsx')).default })
      },
      {
        // The activity dashboard (#1527, epic #1502).
        path: 'activities/:id',
        lazy: async () => ({ Component: (await import('../dashboard/page/ActivityDashboardPage.jsx')).default })
      },
      {
        // An activity's reports page (#1580, epic #1503).
        path: 'activities/:id/reports',
        lazy: async () => ({ Component: (await import('../activities/reports/ActivityReportsPage.jsx')).default })
      },
      {
        // The designs library and the create design page (#1553, epic #1505).
        path: 'designs',
        children: [
          { index: true, lazy: async () => ({ Component: (await import('../designs/library/DesignsLibraryPage.jsx')).default }) },
          { path: 'new', lazy: async () => ({ Component: (await import('../designs/create/NewDesignPage.jsx')).default }) },
          // The design viewer (#1554, epic #1505).
          { path: ':id', lazy: async () => ({ Component: (await import('../designs/viewer/DesignViewerPage.jsx')).default }) },
          {
            // The design editor (#1555, epic #1505), with the icons-only sidebar.
            path: ':id/edit',
            handle: { sidebarCollapsed: true },
            lazy: async () => ({ Component: (await import('../designs/editor/DesignEditorPage.jsx')).default })
          }
        ]
      },
      {
        // The case library (#1604, epic #1504).
        path: 'cases',
        children: [
          { index: true, lazy: async () => ({ Component: (await import('../cases/library/CasesLibraryPage.jsx')).default }) },
          // The new case page and a case's editor (#1608), and the case view
          // (#1606), epic #1504. React Router ranks the static `new` above a
          // case's `:id`.
          { path: 'new', lazy: async () => ({ Component: (await import('../cases/editor/NewCasePage.jsx')).default }) },
          { path: ':id/edit', lazy: async () => ({ Component: (await import('../cases/editor/EditCasePage.jsx')).default }) },
          { path: ':id', lazy: async () => ({ Component: (await import('../cases/view/CaseViewPage.jsx')).default }) }
        ]
      },
      {
        // The profile page, with the takeout sections (#1583, epic #1503).
        path: 'profile',
        lazy: async () => ({ Component: (await import('../profile/ProfilePage.jsx')).default })
      },
      {
        // A path below /teacher/ that no page holds opens the home (#1584).
        path: '*',
        element: <Navigate to="/" replace />
      }
    ]
  }
];

// An old `/home#!<route>` link arrives as `/teacher/#!<route>` (#1622): the
// URL becomes the React route it names before the router reads it.
replaceLegacyHashUrl({ location: window.location, history: window.history, basename });

const router = createBrowserRouter(teacherRoutes, { basename });

export default router;
