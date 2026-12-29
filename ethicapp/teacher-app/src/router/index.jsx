import { createBrowserRouter } from 'react-router';
import PlaceholderPage from '../pages/PlaceholderPage.jsx';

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
  });
}

const router = createBrowserRouter(
  [
    ...devRoutes,
    {
      path: '*',
      element: <PlaceholderPage />
    }
  ],
  { basename }
);

export default router;
