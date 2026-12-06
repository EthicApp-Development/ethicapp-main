import { createBrowserRouter, Navigate } from 'react-router-dom';
import ManagementLayout from '../components/layout/ManagementLayout.jsx';
import AiServicesPage from '../pages/AiServicesPage.jsx';
import DiagnosticsPage from '../pages/DiagnosticsPage.jsx';
import InstallationTextEditorPage from '../pages/InstallationTextEditorPage.jsx';
import InstallationTextHistoryPage from '../pages/InstallationTextHistoryPage.jsx';
import InstallationTextsPage from '../pages/InstallationTextsPage.jsx';
import InstitutionPage from '../pages/InstitutionPage.jsx';
import ProfilePage from '../pages/ProfilePage.jsx';
import UserCreatePage from '../pages/UserCreatePage.jsx';
import UsersPage from '../pages/UsersPage.jsx';
import UserShowPage from '../pages/UserShowPage.jsx';

const router = createBrowserRouter([
  {
    path: '/',
    element: <Navigate to="/users" replace />
  },
  {
    path: '/users',
    element: (
      <ManagementLayout>
        <UsersPage />
      </ManagementLayout>
    )
  },
  {
    path: '/users/new',
    element: (
      <ManagementLayout>
        <UserCreatePage />
      </ManagementLayout>
    )
  },
  {
    path: '/users/:id',
    element: (
      <ManagementLayout>
        <UserShowPage />
      </ManagementLayout>
    )
  },
  {
    path: '/institution',
    element: (
      <ManagementLayout>
        <InstitutionPage />
      </ManagementLayout>
    )
  },
  {
    path: '/texts',
    element: (
      <ManagementLayout>
        <InstallationTextsPage />
      </ManagementLayout>
    )
  },
  {
    path: '/texts/:documentKey/:locale',
    element: (
      <ManagementLayout>
        <InstallationTextEditorPage />
      </ManagementLayout>
    )
  },
  {
    path: '/texts/:documentKey/:locale/history',
    element: (
      <ManagementLayout>
        <InstallationTextHistoryPage />
      </ManagementLayout>
    )
  },
  {
    path: '/ai-services',
    element: (
      <ManagementLayout>
        <AiServicesPage />
      </ManagementLayout>
    )
  },
  {
    path: '/diagnostics',
    element: (
      <ManagementLayout>
        <DiagnosticsPage />
      </ManagementLayout>
    )
  },
  {
    path: '/profile',
    element: (
      <ManagementLayout>
        <ProfilePage />
      </ManagementLayout>
    )
  },
  {
    path: '*',
    element: <Navigate to="/users" replace />
  }
], {
  basename: '/mng'
});

export default router;
