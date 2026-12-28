import { createBrowserRouter } from 'react-router';
import PlaceholderPage from '../pages/PlaceholderPage.jsx';

// The app is served under Vite's base (/teacher/), and the backend answers
// every client route below it with index.html, so routes here are relative
// to that base.
const basename = import.meta.env.BASE_URL.replace(/\/$/, '');

const router = createBrowserRouter(
  [
    {
      path: '*',
      element: <PlaceholderPage />
    }
  ],
  { basename }
);

export default router;
