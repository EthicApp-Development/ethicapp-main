import { RouterProvider } from 'react-router';
import TeacherI18nProvider from './i18n/TeacherI18nProvider.jsx';
import router from './router/index.jsx';

// Providers (API client, session expiry, shell) wrap the router here as later
// sub-issues of epic #1501 add them. The i18n provider reads the profile's
// locale on its own until the shell (#1511) passes it the API client's loader.
export default function App() {
  return (
    <TeacherI18nProvider>
      <RouterProvider router={router} />
    </TeacherI18nProvider>
  );
}
