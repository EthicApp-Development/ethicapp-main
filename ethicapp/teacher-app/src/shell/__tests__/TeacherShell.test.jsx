import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TeacherI18nProvider from '../../i18n/TeacherI18nProvider.jsx';
import { TEACHER_SOURCE_CATALOGS } from '../../i18n/catalogs.js';
import { ShellDataContext } from '../ShellDataContext.js';
import TeacherShell from '../TeacherShell.jsx';
import TeacherSidebar from '../TeacherSidebar.jsx';
import { createShellDataSource } from '../shellData.js';

// The React teacher shell (#1511): the AngularJS shell's top bar, sidebar and
// impersonation form, drawn from GET /users/profile and GET /users/session
// through a fake API client.

const PROFILE = {
  id: 7,
  firstname: 'Profesor',
  lastname: 'Demo',
  name: 'Profesor Demo',
  role: 'P',
  preferred_locale: 'en_US',
  profile_image_topbar_path: null
};

function fakeApi({ profile = PROFILE, session = { role: 'P', impersonating: false } } = {}) {
  return {
    get: vi.fn(async (url) => {
      if (url === '/users/profile') return { success: true, data: profile };
      if (url === '/users/session') return { success: true, data: session };
      throw new Error(`Unexpected GET ${url}`);
    })
  };
}

// A page inside the shell that shows its route.
function RoutePage() {
  return <p>{useLocation().pathname}</p>;
}

function setViewportWidth(width) {
  window.happyDOM.setViewport({ width, height: 900 });
}

function renderShell({
  api = fakeApi(),
  path = '/',
  locale = 'en_US',
  children = [{ path: '*', element: <RoutePage /> }]
} = {}) {
  const source = createShellDataSource(api);
  const router = createMemoryRouter([{ element: <TeacherShell />, children }], { initialEntries: [path] });
  const view = render(
    <ShellDataContext.Provider value={source}>
      <TeacherI18nProvider loadProfileLocale={source.loadProfileLocale} initialLocale={() => locale}>
        <RouterProvider router={router} />
      </TeacherI18nProvider>
    </ShellDataContext.Provider>
  );
  return { ...view, api, router };
}

const workspace = (container) => container.querySelector('.teacher-workspace');

afterEach(() => {
  setViewportWidth(1024);
});

describe('TeacherShell', () => {
  it('draws the top bar: brand, profile link with the name (a router link since #1583), logout', async () => {
    setViewportWidth(1400);
    renderShell();

    const banner = screen.getByRole('banner');
    // The brand opens the home, the index route (#1584).
    expect(within(banner).getByRole('img', { name: 'EthicApp' }).closest('a')).toHaveAttribute('href', '/');
    const profileLink = await within(banner).findByRole('link', { name: 'Profesor Demo' });
    expect(profileLink).toHaveAttribute('href', '/profile');
    expect(profileLink.querySelector('img')).toHaveAttribute(
      'src',
      // The app's own file, at its source path under Vitest (#1621).
      expect.stringMatching(/^\/src\/assets\/images\/user-placeholder\/avatar-placeholder-64\.svg\?no-inline&v=\d+$/)
    );
    expect(within(banner).getByRole('link', { name: 'Exit Ethicapp' })).toHaveAttribute('href', '/logout');
  });

  it('shows "Profile" until the profile loads', () => {
    renderShell({ api: { get: () => new Promise(() => {}) } });

    expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile');
  });

  it('links every section through the router, in a named navigation', async () => {
    renderShell();

    const navigation = screen.getByRole('navigation', { name: 'Teacher navigation' });
    const links = within(navigation).getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Home', '/'],
      ['Launch Activity', '/activities/new'],
      ['Activities', '/activities'],
      ['Designs', '/designs'],
      ['Cases', '/cases']
    ]);
    // The home is the index route (#1584), marked at `/` only.
    expect(links.filter((link) => link.hasAttribute('aria-current')).map((link) => link.textContent)).toEqual(['Home']);
    expect(screen.getByRole('main')).toHaveTextContent('/');
    await screen.findByRole('link', { name: 'Profesor Demo' });
  });

  it('marks Activities, a router link since #1579, on the activity dashboard (#1535)', () => {
    const router = createMemoryRouter([{
      path: '*',
      element: <TeacherSidebar id="sidebar" hidden={false} onNavigate={() => {}} />
    }], { initialEntries: ['/activities/42'] });
    render(
      <TeacherI18nProvider loadProfileLocale={async () => null} initialLocale={() => 'en_US'}>
        <RouterProvider router={router} />
      </TeacherI18nProvider>
    );

    const activities = screen.getByRole('link', { name: 'Activities' });
    expect(activities).toHaveAttribute('href', '/activities');
    expect(activities).toHaveAttribute('aria-current', 'page');
    expect(activities).toHaveClass('active');
    expect(screen.getByRole('link', { name: 'Launch Activity' })).not.toHaveAttribute('aria-current');
  });

  it('links a ported section through the router, and marks it on its pages', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const router = createMemoryRouter([{
      path: '*',
      element: <TeacherSidebar id="sidebar" hidden={false} onNavigate={onNavigate} />
    }], { initialEntries: ['/designs/4'] });
    render(
      <TeacherI18nProvider loadProfileLocale={async () => null} initialLocale={() => 'en_US'}>
        <RouterProvider router={router} />
      </TeacherI18nProvider>
    );

    const designs = screen.getByRole('link', { name: 'Designs' });
    expect(designs).toHaveAttribute('href', '/designs');
    expect(designs).toHaveAttribute('aria-current', 'page');
    expect(designs).toHaveClass('active');
    expect(screen.getByRole('link', { name: 'Cases' })).toHaveAttribute('href', '/cases');

    await user.click(designs);
    expect(router.state.location.pathname).toBe('/designs');
    expect(onNavigate).toHaveBeenCalled();
  });

  it('reads the profile once, for the name and the locale', async () => {
    const api = fakeApi({ profile: { ...PROFILE, preferred_locale: 'es_CL' } });
    renderShell({ api, locale: 'en_US' });

    const spanish = TEACHER_SOURCE_CATALOGS.es_CL;
    expect(await screen.findByRole('navigation', { name: spanish.teacher_shell_navigation })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: spanish.nav_pill_title_designs })).toHaveAttribute('href', '/designs');
    expect(screen.getByRole('button', { name: spanish.teacher_shell_toggle_navigation })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: spanish.exitEthicapp })).toBeInTheDocument();
    expect(api.get.mock.calls.map(([url]) => url).filter((url) => url === '/users/profile')).toHaveLength(1);
  });

  it('shows the hidden institution logo slot only when the logo loads', () => {
    const { container } = renderShell();
    const logo = container.querySelector('.teacher-institution-logo');
    expect(logo).toHaveAttribute('src', '/institution/logo');
    expect(logo).toHaveAttribute('alt', 'Institution');

    act(() => {
      logo.dispatchEvent(new Event('error'));
    });
    expect(container.querySelector('.teacher-institution-logo-slot')).toBeNull();
  });
});

describe('the impersonation form', () => {
  it('posts to the stop endpoint while an administrator impersonates', async () => {
    const { container } = renderShell({ api: fakeApi({ session: { role: 'P', impersonating: true } }) });

    const button = await screen.findByRole('button', { name: 'Back to management console' });
    expect(button).toHaveAttribute('type', 'submit');
    const form = button.closest('form');
    expect(form).toHaveAttribute('method', 'post');
    expect(form).toHaveAttribute('action', '/api/admin/impersonation/stop');
    expect(workspace(container)).toHaveClass('teacher-workspace-admin-inspection');
  });

  it('is absent outside an impersonation, and when the flags fail to load', async () => {
    const { container } = renderShell();
    await screen.findByRole('link', { name: 'Profesor Demo' });
    expect(screen.queryByRole('button', { name: 'Back to management console' })).toBeNull();
    expect(workspace(container)).not.toHaveClass('teacher-workspace-admin-inspection');

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = {
      get: vi.fn(async (url) => {
        if (url === '/users/session') throw new Error('boom');
        return { data: PROFILE };
      })
    };
    renderShell({ api: failing });
    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Back to management console' })).toBeNull();
    consoleError.mockRestore();
  });
});

describe('the sidebar toggle', () => {
  it('switches a wide sidebar between labels and icons only', async () => {
    setViewportWidth(1400);
    const user = userEvent.setup();
    const { container } = renderShell();
    const toggle = screen.getByRole('button', { name: 'Show or hide navigation' });

    expect(toggle).toHaveAttribute('aria-controls', 'teacher-sidebar');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(workspace(container)).not.toHaveClass('teacher-sidebar-collapsed');

    await user.click(toggle);
    expect(workspace(container)).toHaveClass('teacher-sidebar-collapsed');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Icons only: the labels stay in the links for screen readers.
    expect(screen.getByRole('link', { name: 'Designs' })).toBeInTheDocument();

    toggle.focus();
    await user.keyboard('{Enter}');
    expect(workspace(container)).not.toHaveClass('teacher-sidebar-collapsed');
  });

  it('slides a narrow sidebar in and out, out of the keyboard order while hidden', async () => {
    setViewportWidth(600);
    const user = userEvent.setup();
    const { container } = renderShell();
    const toggle = screen.getByRole('button', { name: 'Show or hide navigation' });
    const sidebar = container.querySelector('#teacher-sidebar');

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(sidebar).toHaveAttribute('inert');

    await user.click(toggle);
    expect(workspace(container)).toHaveClass('teacher-sidebar-open');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(sidebar).not.toHaveAttribute('inert');

    await user.keyboard('{Escape}');
    expect(workspace(container)).not.toHaveClass('teacher-sidebar-open');
    expect(sidebar).toHaveAttribute('inert');

    await user.click(toggle);
    await user.click(container.querySelector('.teacher-mobile-backdrop'));
    expect(workspace(container)).not.toHaveClass('teacher-sidebar-open');
  });

  it('starts with icons only on a route that asks for it', async () => {
    setViewportWidth(1400);
    const { container, router } = renderShell({
      path: '/editor',
      children: [
        { path: 'editor', handle: { sidebarCollapsed: true }, element: <p>editor</p> },
        { path: '*', element: <RoutePage /> }
      ]
    });

    expect(workspace(container)).toHaveClass('teacher-sidebar-collapsed');
    await act(() => router.navigate('/elsewhere'));
    expect(workspace(container)).not.toHaveClass('teacher-sidebar-collapsed');
  });
});
