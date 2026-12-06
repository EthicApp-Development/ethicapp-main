import { createBrowserRouter, Navigate } from 'react-router-dom';

import LoginPage from '../pages/LoginPage';
import RegisterPage from '../pages/RegisterPage';
import ForgotPasswordPage from '../pages/ForgotPasswordPage';
import ResetPasswordPage from '../pages/ResetPasswordPage';
import LogoutPage from '../pages/LogoutPage';
import AcceptTextsPage from '../pages/AcceptTextsPage';

import NotFoundPage from '../pages/NotFoundPage';
import PrivacyPolicyPage from '../pages/PrivacyPolicyPage';
import TermsOfUsePage from '../pages/TermsOfUsePage';

const router = createBrowserRouter([
  {
    path: '/',
    element: <Navigate to="/login" replace />
  },
  {
    path: '/login',
    element: <LoginPage />
  },
  {
    path: '/logout',
    element: <LogoutPage />
  },  
  {
    path: '/register',
    element: <RegisterPage />
  },
  {
    // The acceptance step of a sign-in with a legal text to accept (#1250).
    path: '/accept-texts',
    element: <AcceptTextsPage />
  },
  {
    path: '/forgot',
    element: <ForgotPasswordPage />
  },
  {
    path: '/reset-password',
    element: <ResetPasswordPage />
  },
  {
    path: '/privacy',
    element: <PrivacyPolicyPage />
  },
  {
    path: '/terms',
    element: <TermsOfUsePage />
  },  
  {
    path: '*',
    element: <NotFoundPage />
  }
],
{
  basename: '/auth'
});

export default router;
