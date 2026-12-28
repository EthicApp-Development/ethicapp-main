import { RouterProvider } from 'react-router';
import router from './router/index.jsx';

// Providers (i18n, API client, session expiry, shell) wrap the router here as
// later sub-issues of epic #1501 add them.
export default function App() {
  return <RouterProvider router={router} />;
}
