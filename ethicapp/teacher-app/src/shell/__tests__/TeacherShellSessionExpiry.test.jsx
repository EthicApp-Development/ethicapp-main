import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../api/apiClient.js';
import { sessionExpiry } from '../../api/sessionExpiry.js';
import TeacherI18nProvider from '../../i18n/TeacherI18nProvider.jsx';
import { TEACHER_SOURCE_CATALOGS } from '../../i18n/catalogs.js';
import PlaceholderPage from '../../pages/PlaceholderPage.jsx';
import { ShellDataContext } from '../ShellDataContext.js';
import TeacherShell from '../TeacherShell.jsx';
import { createShellDataSource } from '../shellData.js';

// An expired session found by the shell's own reads starts the page's expiry
// flow, and the shell shows its notice once (#1511). The page's flow is a
// module singleton, so this file has it to itself; fake timers hold its
// redirect to sign-in.

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the shell on an expired session', () => {
  it('shows the expiry notice once, from the profile and session reads', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 401 }));
    const api = createApiClient({ fetch, onExpired: ({ requestId }) => sessionExpiry.start({ requestId }) });
    const source = createShellDataSource(api);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const router = createMemoryRouter(
      [{ element: <TeacherShell />, children: [{ path: '*', element: <PlaceholderPage /> }] }],
      { initialEntries: ['/'] }
    );

    render(
      <ShellDataContext.Provider value={source}>
        <TeacherI18nProvider loadProfileLocale={source.loadProfileLocale} initialLocale={() => 'en_US'}>
          <RouterProvider router={router} />
        </TeacherI18nProvider>
      </ShellDataContext.Provider>
    );

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(TEACHER_SOURCE_CATALOGS.en_US.session_expired_notice);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('link', { name: TEACHER_SOURCE_CATALOGS.en_US.session_expired_sign_in_now }))
      .toHaveAttribute('href', '/auth/login');
    expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual(['/users/profile', '/users/session']);
    // The shell itself logs nothing for an expired session.
    expect(consoleError.mock.calls.filter(([message]) => /teacher shell/.test(message))).toEqual([]);
    consoleError.mockRestore();
  });
});
