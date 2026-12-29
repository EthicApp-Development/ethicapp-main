import { RouterProvider } from 'react-router';
import TeacherI18nProvider from './i18n/TeacherI18nProvider.jsx';
import router from './router/index.jsx';
import { ShellDataContext, teacherShellData } from './shell/ShellDataContext.js';

// The shell's data (src/shell/shellData.js) is read through the API client,
// and the i18n provider takes the profile's locale from the same profile
// request, so an expired session starts the expiry flow (#1511).
export default function App() {
  return (
    <ShellDataContext.Provider value={teacherShellData}>
      <TeacherI18nProvider loadProfileLocale={teacherShellData.loadProfileLocale}>
        <RouterProvider router={router} />
      </TeacherI18nProvider>
    </ShellDataContext.Provider>
  );
}
