// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppProviders } from '../../app/providers.jsx';
import { fetchUserById, setTestAccount } from '../../api/usersApi.js';
import UserShowPage from '../UserShowPage.jsx';

vi.mock('../../api/usersApi.js', () => ({
  confirmAccount: vi.fn(),
  deleteAccount: vi.fn(),
  fetchUserById: vi.fn(),
  impersonateProfessor: vi.fn(),
  setTestAccount: vi.fn(),
  triggerPasswordReset: vi.fn(),
  updateUser: vi.fn()
}));

vi.mock('../../api/userTextAcceptancesApi.js', () => ({
  fetchUserTextAcceptances: vi.fn(async () => ({ acceptances: [] }))
}));

vi.mock('../../api/profileApi.js', () => ({
  fetchProfile: vi.fn(async () => ({ id: 1, role: 'S' })),
  fetchPasskeys: vi.fn(async () => ({ passkeys: [] })),
  startPasskeyAuthentication: vi.fn()
}));

const STORED_EMAIL = 'alumno1@example.test';

const student = Object.freeze({
  id: 22,
  firstname: 'Alumno',
  lastname: 'Uno',
  sex: 'O',
  email: STORED_EMAIL,
  role: 'A',
  active: true,
  emailConfirmed: true,
  status: 'active',
  isTestAccount: false,
  lastLoginAt: null,
  createdAt: '2026-03-01T12:00:00.000Z'
});

let container;
let root;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderPage() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  await act(async () => {
    root.render(
      <AppProviders>
        <MemoryRouter initialEntries={['/users/22']}>
          <Routes>
            <Route path="/users/:id" element={<UserShowPage />} />
          </Routes>
        </MemoryRouter>
      </AppProviders>
    );
  });
  await flush();
}

async function typeInto(input, value) {
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  await act(async () => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

function byTestId(testId) {
  return document.querySelector(`[data-testid="${testId}"]`);
}

function dialog() {
  return document.querySelector('.modal');
}

async function confirmDialogWithPassword() {
  await typeInto(document.querySelector('#sensitive-action-password'), 'admin-secret');
  await click(byTestId('sensitive-action-confirm'));
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(fetchUserById).mockReset().mockResolvedValue({ ...student });
  vi.mocked(setTestAccount).mockReset().mockImplementation(async (id, payload) => ({
    id: Number(id),
    isTestAccount: payload.is_test_account
  }));
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  document.body.innerHTML = '';
});

describe('UserShowPage: test accounts (#1335)', () => {
  it('marks a student as a test account after the step-up confirmation, keeping unsaved edits', async () => {
    await renderPage();
    expect(byTestId('test-account-state').getAttribute('data-test-account')).toBe('false');
    expect(byTestId('test-account-heading-badge')).toBeNull();

    await typeInto(container.querySelector('input[type="email"]'), 'edited@example.test');
    await click(byTestId('test-account-button'));

    expect(dialog().textContent).toContain('Mark this account as a test account?');
    expect(dialog().textContent).toContain(`Alumno Uno (${STORED_EMAIL})`);
    expect(byTestId('sensitive-action-confirm').textContent).toBe('Mark as test account');

    await confirmDialogWithPassword();

    expect(setTestAccount).toHaveBeenCalledWith('22', {
      admin_password: 'admin-secret',
      recaptcha_token: '',
      is_test_account: true
    });
    expect(container.querySelector('.alert-success').textContent).toContain('Alumno Uno is now a test account.');
    expect(byTestId('test-account-state').getAttribute('data-test-account')).toBe('true');
    expect(byTestId('test-account-heading-badge').textContent).toBe('Test account');
    expect(byTestId('test-account-button').textContent).toBe('Remove test account mark');
    // The page did not reload the account, so the edit is still there.
    expect(fetchUserById).toHaveBeenCalledTimes(1);
    expect(container.querySelector('input[type="email"]').value).toBe('edited@example.test');
  });

  it('unmarks a teacher marked as a test account', async () => {
    vi.mocked(fetchUserById).mockResolvedValue({ ...student, role: 'P', isTestAccount: true });
    await renderPage();

    await click(byTestId('test-account-button'));
    expect(dialog().textContent).toContain('Remove the test account mark?');
    await confirmDialogWithPassword();

    expect(setTestAccount).toHaveBeenCalledWith('22', expect.objectContaining({ is_test_account: false }));
    expect(container.querySelector('.alert-success').textContent).toContain('Alumno Uno is no longer a test account.');
    expect(byTestId('test-account-state').getAttribute('data-test-account')).toBe('false');
  });

  it('sends nothing when the administrator cancels', async () => {
    await renderPage();

    await click(byTestId('test-account-button'));
    await click(document.querySelector('.modal .btn-outline-secondary, .modal .btn-secondary'));

    expect(setTestAccount).not.toHaveBeenCalled();
    expect(byTestId('test-account-state').getAttribute('data-test-account')).toBe('false');
  });

  it('reports a refusal and reloads the account', async () => {
    vi.mocked(setTestAccount).mockRejectedValue(
      Object.assign(new Error('TEST_ACCOUNT_ROLE_NOT_ALLOWED'), { code: 'TEST_ACCOUNT_ROLE_NOT_ALLOWED' })
    );
    await renderPage();

    await click(byTestId('test-account-button'));
    await confirmDialogWithPassword();

    expect(container.querySelector('.alert-danger').textContent).toContain(
      'Only student and teacher accounts can be test accounts, so it was not changed.'
    );
    expect(fetchUserById).toHaveBeenCalledTimes(2);
  });

  it('is not offered for administrators', async () => {
    vi.mocked(fetchUserById).mockResolvedValue({ ...student, role: 'S' });
    await renderPage();

    expect(byTestId('test-account-panel')).toBeNull();
  });

  it('shows the mark of an anonymized account without the action', async () => {
    vi.mocked(fetchUserById).mockResolvedValue({
      ...student,
      active: false,
      emailConfirmed: false,
      status: 'anonymized',
      isTestAccount: true
    });
    await renderPage();

    expect(byTestId('test-account-state').getAttribute('data-test-account')).toBe('true');
    expect(byTestId('test-account-button')).toBeNull();
  });

  it('is in Spanish for a Spanish-speaking administrator', async () => {
    const languages = vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['es-CL']);
    const language = vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('es-CL');
    try {
      await renderPage();

      expect(byTestId('test-account-panel').querySelector('h2').textContent).toBe('Cuenta de prueba');
      expect(byTestId('test-account-button').textContent).toBe('Marcar como cuenta de prueba');
    } finally {
      languages.mockRestore();
      language.mockRestore();
    }
  });
});
